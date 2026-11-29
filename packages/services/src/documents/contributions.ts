import { type Prisma, prisma } from "@mtm/database";
import {
  type OperatingTerms,
  businessDayToDate,
  draftContributionEntry,
  isFleetManager,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { refuseUnauthorised } from "../audit/authorization-denied";
import { type ContributionInput, contributionInputSchema } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import { snapshotDay } from "../audit/snapshot-values";
import {
  type Lineage,
  type Succession,
  type VoidRules,
  correctionOf,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidDocument,
} from "./lineage";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager, assertFleetMayWrite } from "../shared/actor";
import { mayActFor } from "./contribution-policy";
import { type Page, cursorPage } from "../shared/page";
import { operatingTerms } from "../shared/terms";
import { assertActivePartner } from "./partners";

/**
 * Capital sent in by a partner.
 *
 * A partner may record their own contributions and no one else's: it is their
 * own money, and attributing it wrongly would distort every ownership share
 * derived from it. The manager may record any of them, since transfers are
 * collected on the ground.
 */

const CONTRIBUTION_SELECTION = {
  id: true,
  date: true,
  amount: true,
  // The foreign debit lives in its own row, because it only exists for a fleet
  // whose partners send money in another currency.
  transfer: {
    select: { currencyCode: true, amount: true, fees: true, minorUnitExponent: true },
  },
  reference: true,
  purpose: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  partner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, sizeBytes: true },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.ContributionSelect;

export type ContributionRecord = Prisma.ContributionGetPayload<{
  select: typeof CONTRIBUTION_SELECTION;
}>;

export interface RecordContributionResult {
  readonly contribution: ContributionRecord;
  readonly alreadyRecorded: boolean;
}

/** The foreign debit behind a contribution, stored in its own row. */
interface ForeignTransfer {
  readonly currencyCode: string;
  readonly amount: number;
  readonly fees: number;
  readonly minorUnitExponent: number;
}

/**
 * The debit a contribution names, when the money genuinely arrived in another
 * currency — which requires the operation to declare a parity. Without one
 * there is nothing to convert and nothing worth storing.
 */
function foreignTransferOf(
  input: ContributionInput,
  terms: OperatingTerms,
): ForeignTransfer | null {
  return input.foreignAmount != null && terms.fixedRate
    ? {
        currencyCode: terms.fixedRate.foreignCode,
        amount: input.foreignAmount,
        fees: input.foreignFees ?? 0,
        minorUnitExponent: terms.fixedRate.foreignMinorUnitExponent,
      }
    : null;
}

async function assertMayActFor(actor: Actor, partnerId: string): Promise<void> {
  if (!mayActFor(actor, partnerId)) await refuseUnauthorised(actor, "contribution-partner");
}

/** How a contribution is voided: behind its lock, only by the manager or its own partner. */
function contributionVoid(actor: Actor): (id: string) => VoidRules {
  return (id) => ({
    judge: async (tx) => {
      if (isFleetManager(actor.role)) return;
      const { partnerId } = await tx.contribution.findUniqueOrThrow({
        where: { id },
        select: { partnerId: true },
      });
      await assertMayActFor(actor, partnerId);
    },
  });
}

/**
 * The one body that writes a contribution, for a first entry, a correction and
 * a revert alike: from an active partner, with the foreign debit behind it
 * written in the same statement — before the line that puts it in the books —
 * and, for a successor, recorded in the trail.
 */
async function writeContribution(
  tx: Prisma.TransactionClient,
  input: ContributionInput,
  transfer: ForeignTransfer | null,
  actor: Actor,
  lineage?: Lineage,
): Promise<ContributionRecord> {
  await assertActivePartner(tx, input.partnerId, "contribution", actor.fleetId);
  const contribution = await tx.contribution.create({
    data: {
      date: businessDayToDate(input.date),
      partnerId: input.partnerId,
      amount: input.amount,
      reference: input.reference ?? null,
      purpose: input.purpose ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
      ...(transfer ? { transfer: { create: transfer } } : {}),
    },
    select: CONTRIBUTION_SELECTION,
  });
  await postLedgerLines(
    tx,
    [draftContributionEntry({ id: contribution.id, date: input.date, amount: input.amount })],
    actor.id,
  );
  await recordSuccession(tx, "contribution", contribution.id, actor.id, lineage);
  return contribution;
}

/**
 * A contribution write, once however often it arrives. One mutation id, one
 * contribution: the same partner, day and amount, and the same foreign debit
 * behind it — what was sent is part of what arrived — and, for a successor, the
 * same place in its lineage.
 */
async function contributionOnce(
  input: ContributionInput,
  transfer: ForeignTransfer | null,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<ContributionRecord>,
): Promise<RecordContributionResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.contribution.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: CONTRIBUTION_SELECTION,
      }),
    storedFacts: (stored) => ({
      partnerId: stored.partner.id,
      date: stored.date,
      amount: stored.amount,
      foreignAmount: stored.transfer?.amount ?? null,
      foreignFees: stored.transfer?.fees ?? null,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      partnerId: input.partnerId,
      date: input.date,
      amount: input.amount,
      foreignAmount: transfer?.amount ?? null,
      foreignFees: transfer?.fees ?? null,
      ...succession,
    },
    day: input.date,
    replay: (stored) => stored,
    write: (terms) => prisma.$transaction((tx) => write(tx, terms)),
  });
  return { contribution: result, alreadyRecorded };
}

export async function recordContribution(
  input: ContributionInput,
  actor: Actor,
): Promise<RecordContributionResult> {
  await assertFleetMayWrite(actor);
  await assertMayActFor(actor, input.partnerId);
  const transfer = foreignTransferOf(input, await operatingTerms());
  return contributionOnce(input, transfer, {}, (tx) =>
    writeContribution(tx, input, transfer, actor),
  );
}

/**
 * Voids a contribution.
 *
 * A partner may cancel their own and no one else's, on the same reasoning that
 * lets them record their own: it is their money, and every ownership share is
 * derived from these rows. The manager may cancel any of them, because
 * transfers are reconciled on the ground.
 */
export async function voidContribution(
  contributionId: string,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetMayWrite(actor);
  await voidDocument({
    ...contributionVoid(actor)(contributionId),
    document: "contribution",
    id: contributionId,
    reason,
    actorId: actor.id,
  });
}

/**
 * Replaces a live contribution with corrected facts under the same lineage.
 *
 * Partners may correct their own — the one they replace and the one they
 * write; the manager may correct any. The successor carries a fresh mutation
 * id so a replay of the correction is answered once.
 */
export async function correctContribution(
  contributionId: string,
  input: ContributionInput,
  reason: string,
  actor: Actor,
): Promise<RecordContributionResult> {
  const changeReason = requireChangeReason(reason);
  await assertFleetMayWrite(actor);
  await assertMayActFor(actor, input.partnerId);
  const transfer = foreignTransferOf(input, await operatingTerms());
  return contributionOnce(input, transfer, { correctsId: contributionId }, async (tx, terms) => {
    const lineage = await correctionOf(tx, {
      ...contributionVoid(actor)(contributionId),
      document: "contribution",
      id: contributionId,
      reason: changeReason,
      actorId: actor.id,
      terms,
    });
    return writeContribution(tx, input, transfer, actor, lineage);
  });
}

/**
 * Writes a contribution of a lineage back as a snapshot of the trail kept it,
 * for `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. The foreign debit is not in the snapshot — it lives
 * in its own row — so it is read from the contribution the snapshot was taken
 * of, and written back as it was.
 */
export async function restoreContribution(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordContributionResult> {
  await assertFleetManager(actor);
  const kept =
    typeof snapshot.id === "string"
      ? await prisma.contributionTransfer.findUnique({
          where: { contributionId: snapshot.id },
          select: { currencyCode: true, amount: true, fees: true, minorUnitExponent: true },
        })
      : null;
  const input = restoredInput(contributionInputSchema, {
    clientMutationId,
    date: snapshotDay(snapshot.date),
    partnerId: snapshot.partnerId,
    amount: snapshot.amount,
    foreignAmount: kept?.amount ?? null,
    foreignFees: kept?.fees ?? null,
    reference: snapshot.reference,
    purpose: snapshot.purpose,
  });
  return contributionOnce(input, kept, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "contribution",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: contributionVoid(actor),
    });
    return writeContribution(tx, input, kept, actor, lineage);
  });
}

/**
 * Contributions, newest first: by day, then by when they were written, then
 * by id — an order no two rows share, so a page never repeats or skips one.
 */
export async function listContributions(
  options: Page & { readonly includeVoided?: boolean },
): Promise<ContributionRecord[]> {
  return prisma.contribution.findMany({
    where: options.includeVoided ? {} : { voidedAt: null },
    select: CONTRIBUTION_SELECTION,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    ...cursorPage(options),
  });
}

export async function getContribution(id: string): Promise<ContributionRecord> {
  const row = await prisma.contribution.findUnique({
    where: { id },
    select: CONTRIBUTION_SELECTION,
  });
  if (!row) throw notFound("contribution.one");
  return row;
}

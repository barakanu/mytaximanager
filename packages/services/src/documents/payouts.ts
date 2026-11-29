import { type Prisma, prisma } from "@mtm/database";
import { type OperatingTerms, businessDayToDate, draftPayoutEntry } from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { type PayoutInput, payoutInputSchema } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type Lineage,
  type Succession,
  correctionOf,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidDocument,
} from "./lineage";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { snapshotDay } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { type Page, cursorPage } from "../shared/page";
import { assertActivePartner } from "./partners";

/**
 * Money paid out to a partner: a share of what the fleet earned, or capital
 * handed back.
 *
 * Recorded by the manager, who holds the cash. A `PAYOUT` ledger line takes it
 * out of an account, and the capital screen reads it beside contributions, so a
 * partner's return counts what they have already been paid.
 */

const PAYOUT_SELECTION = {
  id: true,
  date: true,
  amount: true,
  account: true,
  reference: true,
  note: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  partner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
} satisfies Prisma.PayoutSelect;

export type PayoutRecord = Prisma.PayoutGetPayload<{ select: typeof PAYOUT_SELECTION }>;

export interface RecordPayoutResult {
  readonly payout: PayoutRecord;
  readonly alreadyRecorded: boolean;
}

/**
 * The one body that writes a payout, for a first entry, a correction and a
 * revert alike: to an active partner, out of the account it was paid from,
 * and, for a successor, recorded in the trail.
 */
async function writePayout(
  tx: Prisma.TransactionClient,
  input: PayoutInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<PayoutRecord> {
  await assertActivePartner(tx, input.partnerId, "payout", actor.fleetId);
  const created = await tx.payout.create({
    data: {
      partnerId: input.partnerId,
      date: businessDayToDate(input.date),
      amount: input.amount,
      account: input.account,
      reference: input.reference ?? null,
      note: input.note ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: PAYOUT_SELECTION,
  });
  await postLedgerLines(
    tx,
    [
      draftPayoutEntry({
        id: created.id,
        date: input.date,
        amount: input.amount,
        account: input.account,
      }),
    ],
    actor.id,
  );
  await recordSuccession(tx, "payout", created.id, actor.id, lineage);
  return created;
}

/**
 * A payout write, once however often it arrives. One mutation id, one payout:
 * the same partner, day, amount and account — and, for a successor, the same
 * place in its lineage.
 */
async function payoutOnce(
  input: PayoutInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<PayoutRecord>,
): Promise<RecordPayoutResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.payout.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: PAYOUT_SELECTION,
      }),
    storedFacts: (stored) => ({
      partnerId: stored.partner.id,
      date: stored.date,
      amount: stored.amount,
      account: stored.account,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      partnerId: input.partnerId,
      date: input.date,
      amount: input.amount,
      account: input.account,
      ...succession,
    },
    day: input.date,
    replay: (stored) => stored,
    write: (terms) => prisma.$transaction((tx) => write(tx, terms)),
  });
  return { payout: result, alreadyRecorded };
}

export async function recordPayout(input: PayoutInput, actor: Actor): Promise<RecordPayoutResult> {
  await assertFleetManager(actor);
  return payoutOnce(input, {}, (tx) => writePayout(tx, input, actor));
}

/** Voids a payout recorded in error; its ledger line is reversed on the day of the correction. */
export async function voidPayout(payoutId: string, reason: string, actor: Actor): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({ document: "payout", id: payoutId, reason, actorId: actor.id });
}

/** Replaces a live payout with corrected facts under the same lineage. */
export async function correctPayout(
  payoutId: string,
  input: PayoutInput,
  reason: string,
  actor: Actor,
): Promise<RecordPayoutResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return payoutOnce(input, { correctsId: payoutId }, async (tx, terms) => {
    const lineage = await correctionOf(tx, {
      document: "payout",
      id: payoutId,
      reason: changeReason,
      actorId: actor.id,
      terms,
    });
    return writePayout(tx, input, actor, lineage);
  });
}

/**
 * Writes a payout of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day.
 */
export async function restorePayout(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordPayoutResult> {
  await assertFleetManager(actor);
  const input = restoredInput(payoutInputSchema, {
    clientMutationId,
    partnerId: snapshot.partnerId,
    date: snapshotDay(snapshot.date),
    amount: snapshot.amount,
    account: snapshot.account,
    reference: snapshot.reference,
    note: snapshot.note,
  });
  return payoutOnce(input, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "payout",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: () => ({}),
    });
    return writePayout(tx, input, actor, lineage);
  });
}

/** Payouts, newest first, in an order no two rows share (`Page`). */
export async function listPayouts(
  options: Page & { readonly includeVoided?: boolean },
): Promise<PayoutRecord[]> {
  return prisma.payout.findMany({
    where: options.includeVoided ? {} : { voidedAt: null },
    select: PAYOUT_SELECTION,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    ...cursorPage(options),
  });
}

export async function getPayout(id: string): Promise<PayoutRecord> {
  const row = await prisma.payout.findUnique({ where: { id }, select: PAYOUT_SELECTION });
  if (!row) throw notFound("payout.one");
  return row;
}

/** Everything paid out to the partners, live payouts only. */
export async function totalPaidOut(): Promise<number> {
  const result = await prisma.payout.aggregate({
    where: { voidedAt: null },
    _sum: { amount: true },
  });
  return result._sum.amount ?? 0;
}

/** What each partner has been paid, live payouts only. */
export async function paidOutByPartner(): Promise<Map<string, number>> {
  const rows = await prisma.payout.groupBy({
    by: ["partnerId"],
    where: { voidedAt: null },
    _sum: { amount: true },
  });
  return new Map(rows.map((row) => [row.partnerId, row._sum.amount ?? 0]));
}

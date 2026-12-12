import { prisma } from "@mtm/database";
import {
  type Account,
  type BusinessDay,
  LedgerEntryKind,
  dateToBusinessDay,
  draftTransferEntries,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { AdjustmentInput, TransferInput } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockLedgerGroup } from "../shared/locks";
import { correctionMoment, operatingTerms } from "../shared/terms";
import { postLedgerLines, recordOnce, reverseEntriesOf } from "./write-path";

/**
 * Moving money between the two accounts, and reconciling one of them.
 *
 * A transfer and an adjustment have no record of their own: their legs share
 * a group id, which is the request's mutation id, and that is how they replay
 * and how they are voided.
 */

/**
 * Voids a transfer or adjustment by its group id.
 *
 * Those movements have no parent row to flag — only linked ledger legs — so the
 * void reason lives on the reversing entries' note and the author on their
 * `createdById`. A second void is refused: every live leg is already reversed,
 * and reversing again would invent cash. The group is locked first, so two
 * voids racing each other end with one correction and one refusal rather than
 * a constraint error nobody can read.
 */
export async function voidLedgerGroup(
  groupId: string,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  const actorId = actor.id;
  const changeReason = requireChangeReason(reason);
  // Read before the transaction: the moment inside it is then a clock reading
  // against these terms, never a query holding the group's lock.
  const terms = await operatingTerms();
  await prisma.$transaction(async (tx) => {
    await lockLedgerGroup(tx, groupId);
    const legs = await tx.ledgerEntry.findMany({
      where: { groupId, kind: { in: ["TRANSFER", "ADJUSTMENT"] } },
      select: {
        account: true,
        amount: true,
        date: true,
        kind: true,
        note: true,
        reversedBy: { select: { id: true } },
      },
    });
    if (legs.length === 0) throw notFound("cashbook.movement");
    if (legs.every((leg) => leg.reversedBy)) {
      throw conflict("correction.alreadyVoided", "Ledger group already voided");
    }

    const correction = correctionMoment(terms);
    await reverseEntriesOf(tx, { groupId }, correction.day, { actorId, note: changeReason });
    await recordAuditEvent(tx, {
      actorId,
      action: "VOID",
      entityType: "LedgerGroup",
      entityId: groupId,
      reason: changeReason,
      lineageId: groupId,
      before: { groupId, legs: legs.map((leg) => snapshotFor("LedgerGroup", leg)) },
      after: { groupId, voidedAt: correction.at.toISOString(), voidReason: changeReason },
    });
  });
}

export interface TransferResult {
  readonly groupId: string;
  readonly alreadyRecorded: boolean;
}

interface MovementLeg {
  readonly account: Account;
  readonly amount: number;
  readonly date: BusinessDay;
  readonly kind: LedgerEntryKind;
}

/** The legs of a movement as one fact, so one id cannot carry two movements. */
function movementFact(legs: readonly MovementLeg[]): string {
  return legs
    .map((leg) => `${leg.kind}:${leg.account}:${leg.amount}:${leg.date}`)
    .sort((a, b) => a.localeCompare(b))
    .join("|");
}

/**
 * The legs a movement's mutation id already wrote, or null.
 *
 * Read on the day the movement is about: posted later because that day was
 * closed, it is still the same movement.
 */
async function storedMovement(groupId: string): Promise<MovementLeg[] | null> {
  const stored = await prisma.ledgerEntry.findMany({
    where: { groupId, kind: { in: ["TRANSFER", "ADJUSTMENT"] } },
    select: { account: true, amount: true, date: true, occurredOn: true, kind: true },
  });
  if (stored.length === 0) return null;
  return stored.map((leg) => ({
    account: leg.account,
    amount: leg.amount,
    kind: leg.kind,
    date: dateToBusinessDay(leg.occurredOn ?? leg.date),
  }));
}

/**
 * Moves money between the two accounts, as two linked legs.
 *
 * Idempotence is carried by the group id, which is the client mutation id: a
 * replay finds the group already present and writes nothing. Two replays
 * racing each other both pass that check; the unique index on (group, account)
 * refuses the second, and it is answered as the replay it is.
 */
export async function recordTransfer(input: TransferInput, actor: Actor): Promise<TransferResult> {
  await assertFleetManager(actor);
  const actorId = actor.id;
  const groupId = input.clientMutationId;
  const entries = draftTransferEntries({
    date: input.date,
    amount: input.amount,
    from: input.from,
    to: input.to,
    note: input.label,
    groupId,
  });

  const { alreadyRecorded } = await recordOnce({
    find: () => storedMovement(groupId),
    storedFacts: (legs) => ({ legs: movementFact(legs) }),
    requestFacts: { legs: movementFact(entries) },
    day: input.date,
    replay: () => undefined,
    write: () => prisma.$transaction((tx) => postLedgerLines(tx, entries, actorId)),
  });
  return { groupId, alreadyRecorded };
}

/**
 * Records a manual adjustment, always paired with a stated reason.
 *
 * This is the only way to move a balance without an underlying operation, and
 * it exists so that a real-world discrepancy can be reconciled openly instead of
 * being hidden by editing history. The direction arrives as a choice, the way
 * the form asks for it, rather than as a sign a phone keyboard can slip in.
 *
 * Idempotence follows the same group-id pattern as transfers.
 */
export async function recordAdjustment(
  input: AdjustmentInput,
  actor: Actor,
): Promise<{ alreadyRecorded: boolean }> {
  await assertFleetManager(actor);
  const actorId = actor.id;
  const groupId = input.clientMutationId;
  const leg = {
    account: input.account,
    amount: input.direction === "OUT" ? -input.amount : input.amount,
    date: input.date,
    kind: LedgerEntryKind.ADJUSTMENT,
    note: input.reason,
    groupId,
  };

  const { alreadyRecorded } = await recordOnce({
    find: () => storedMovement(groupId),
    storedFacts: (legs) => ({ legs: movementFact(legs) }),
    requestFacts: { legs: movementFact([leg]) },
    day: input.date,
    replay: () => undefined,
    write: async () => {
      // A zero-amount entry means nothing and the database refuses it. Refusing
      // it here turns a raw constraint violation into something a form can show.
      if (input.amount <= 0) {
        throw invalidInput("validation.amountPositive", "An adjustment must move an amount");
      }
      await prisma.$transaction((tx) => postLedgerLines(tx, [leg], actorId));
    },
  });
  return { alreadyRecorded };
}

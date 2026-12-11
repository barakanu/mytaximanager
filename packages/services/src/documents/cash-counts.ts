import { type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import {
  type Account,
  type BusinessDay,
  type OperatingTerms,
  businessDayToDate,
  cashCountBreaches,
  cashCountVariance,
  draftCashCountEntry,
} from "@mtm/domain";
import { DomainRefusal, conflict, notFound, refusedInput } from "@mtm/domain/errors";
import { type CashCountInput, cashCountInputSchema } from "@mtm/domain/validation";
import { restoredDay, snapshotDay } from "../audit/snapshot-values";
import { requireChangeReason } from "../audit/events";
import {
  type Lineage,
  type Succession,
  type VoidRules,
  correctionOf,
  liveDocumentOf,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidWithEvent,
} from "./lineage";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockBalances } from "../shared/locks";
import { operatingTerms } from "../shared/terms";
import { balanceThrough, underLaterCounts } from "./cash-count-books";

export { bookBalanceThrough } from "./cash-count-books";

/**
 * A count of one account on one day.
 *
 * The manager types what was in the drawer. The books are read in the same
 * transaction, after anything this correction has just reversed, and the gap
 * is posted as an adjustment — or not posted at all, when the two agree. A
 * second live count of the same account on the same day is a correction of
 * the first, not another one beside it.
 *
 * Every write here holds the balances alone (`lockBalances`) before it reads
 * a sum or locks a row, so no line is posted between the read and the gap.
 * And none moves the books under a later count of the same account
 * (`underLaterCounts`).
 */

const CASH_COUNT_SELECTION = {
  id: true,
  date: true,
  account: true,
  countedAmount: true,
  bookBalance: true,
  variance: true,
  note: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
} satisfies Prisma.CashCountSelect;

export type CashCountRecord = Prisma.CashCountGetPayload<{ select: typeof CASH_COUNT_SELECTION }>;

export interface RecordCashCountResult {
  readonly count: CashCountRecord;
  readonly alreadyRecorded: boolean;
}

/**
 * How a count is voided — by a void, a correction and a revert alike.
 *
 * The balances are held before the count's own row, as every count write
 * holds them: a void that took the row first and a correction that took the
 * balances first would wait on each other. And the gap is reversed on the day
 * that was counted rather than the day of the correction, so the books
 * through that day no longer hold it.
 */
const COUNT_VOID: VoidRules = {
  lockFirst: lockBalances,
  reversalDay: (count) => restoredDay(count.date),
};

/**
 * The one body that writes a count, for a first entry, a correction and a
 * revert alike. The balance is the sum committed in this transaction, so a
 * correction reads the books after the count it replaces has been reversed.
 */
async function writeCashCount(
  tx: Prisma.TransactionClient,
  input: CashCountInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<CashCountRecord> {
  await lockBalances(tx);
  const bookBalance = await balanceThrough(tx, input.account, input.date);
  const note = input.note ?? null;
  const variance = cashCountVariance(input.counted, bookBalance);
  const [breach] = cashCountBreaches({ counted: input.counted, bookBalance, note });
  if (breach) {
    // A revert has no reason to give and no field to give it in: the count it
    // puts back matched books that have moved since. Said to the form itself,
    // where the reader of the history can see it.
    if (lineage?.action === "REVERT") {
      throw conflict("cashCount.booksMoved", "The books have moved since that count matched them");
    }
    throw refusedInput(new DomainRefusal(breach.messageKey, breach.message, breach.params));
  }

  const created = await tx.cashCount.create({
    data: {
      date: businessDayToDate(input.date),
      account: input.account,
      countedAmount: input.counted,
      bookBalance,
      variance,
      note,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: CASH_COUNT_SELECTION,
  });
  if (variance !== 0 && note !== null) {
    await postLedgerLines(
      tx,
      [
        draftCashCountEntry({
          id: created.id,
          date: input.date,
          account: input.account,
          variance,
          note,
        }),
      ],
      actor.id,
    );
  }
  await recordSuccession(tx, "cashCount", created.id, actor.id, lineage);
  return created;
}

/** A count write, once however often it arrives. */
async function countOnce(
  input: CashCountInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<CashCountRecord>,
): Promise<RecordCashCountResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.cashCount.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: CASH_COUNT_SELECTION,
      }),
    storedFacts: (stored) => ({
      date: stored.date,
      account: stored.account,
      counted: stored.countedAmount,
      note: stored.note,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      date: input.date,
      account: input.account,
      counted: input.counted,
      note: input.note ?? null,
      ...succession,
    },
    day: input.date,
    replay: (stored) => stored,
    write: (terms) => prisma.$transaction((tx) => write(tx, terms)),
    refused: (error) => {
      if (isUniqueViolation(error, "cash_counts_one_live_per_account_day")) {
        throw conflict("cashCount.alreadyForDay", "This account is already counted for that day");
      }
    },
  });
  return { count: result, alreadyRecorded };
}

/** Records a count. The books are read here; the request names only the drawer. */
export async function recordCashCount(
  input: CashCountInput,
  actor: Actor,
): Promise<RecordCashCountResult> {
  await assertFleetManager(actor);
  return countOnce(input, {}, (tx) =>
    underLaterCounts(tx, { writes: input }, () => writeCashCount(tx, input, actor)),
  );
}

/**
 * Voids a count recorded in error; its adjustment, if it posted one, is
 * reversed — unless the account has been counted on a later day, whose books
 * the reversal would move.
 */
export async function voidCashCount(id: string, reason: string, actor: Actor): Promise<void> {
  await assertFleetManager(actor);
  const terms = await operatingTerms();
  await prisma.$transaction((tx) =>
    underLaterCounts(tx, { replaces: id }, () =>
      voidWithEvent(tx, {
        ...COUNT_VOID,
        document: "cashCount",
        id,
        reason,
        actorId: actor.id,
        terms,
      }),
    ),
  );
}

/** Replaces a live count with what was counted again, under the same lineage. */
export async function correctCashCount(
  id: string,
  input: CashCountInput,
  reason: string,
  actor: Actor,
): Promise<RecordCashCountResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return countOnce(input, { correctsId: id }, (tx, terms) =>
    underLaterCounts(tx, { writes: input, replaces: id }, async () => {
      const lineage = await correctionOf(tx, {
        ...COUNT_VOID,
        document: "cashCount",
        id,
        reason: changeReason,
        actorId: actor.id,
        terms,
      });
      return writeCashCount(tx, input, actor, lineage);
    }),
  );
}

/**
 * Writes a count of a lineage back as a snapshot of the trail kept it.
 *
 * The balance is read again: restoring the old gap against books that have
 * since moved would post an adjustment for a drawer nobody recounted. What
 * was counted, and why, are what the trail keeps. A count that matched, put
 * back against books it no longer matches, has no reason to give for the gap
 * and is refused (`cashCount.booksMoved`): the drawer is counted again. So is
 * one that would move the books under a later count, like any other write.
 */
export async function restoreCashCount(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordCashCountResult> {
  await assertFleetManager(actor);
  const input = restoredInput(cashCountInputSchema, {
    clientMutationId,
    date: snapshotDay(snapshot.date),
    account: snapshot.account,
    counted: snapshot.countedAmount,
    note: snapshot.note,
  });
  return countOnce(input, { lineageId }, async (tx, terms) => {
    // Held before the lineage is read, as before every row a count write reads.
    await lockBalances(tx);
    const live = await liveDocumentOf(tx, "cashCount", lineageId);
    return underLaterCounts(tx, { writes: input, replaces: live }, async () => {
      const lineage = await restorationOf(tx, {
        document: "cashCount",
        lineageId,
        reason,
        actorId: actor.id,
        terms,
        rules: () => COUNT_VOID,
      });
      return writeCashCount(tx, input, actor, lineage);
    });
  });
}

/** The live counts of one day, one per account at most. */
export async function cashCountsOn(day: BusinessDay): Promise<CashCountRecord[]> {
  return prisma.cashCount.findMany({
    where: { date: businessDayToDate(day), voidedAt: null },
    select: CASH_COUNT_SELECTION,
    orderBy: [{ account: "asc" }, { id: "asc" }],
  });
}

/** The live count of one account on one day, or null when that drawer was not counted. */
export async function liveCashCount(
  account: Account,
  day: BusinessDay,
): Promise<CashCountRecord | null> {
  return prisma.cashCount.findFirst({
    where: { account, date: businessDayToDate(day), voidedAt: null },
    select: CASH_COUNT_SELECTION,
  });
}

export async function getCashCount(id: string): Promise<CashCountRecord> {
  const row = await prisma.cashCount.findUnique({ where: { id }, select: CASH_COUNT_SELECTION });
  if (!row) throw notFound("cashCount.one");
  return row;
}

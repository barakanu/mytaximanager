import { type Prisma, isUniqueViolation } from "@mtm/database";
import {
  type BusinessDay,
  type DraftLedgerEntry,
  type OperatingTerms,
  draftReversalEntry,
  todayIn,
} from "@mtm/domain";
import { AppError, type MutationFact, assertSameMutation } from "@mtm/domain/errors";
import { postingFor } from "./closing";
import { assertNotBeforeActivityStart } from "../shared/activity-start";
import { shareLockBalances } from "../shared/locks";
import { activityStart, assertNotInTheFuture, operatingTerms } from "../shared/terms";

/**
 * The one way a money write reaches the ledger.
 *
 * Every writer used to carry its own copy of the same sequences — the replay
 * check, the ledger insert, the reversal — and the copies drifted: one replay
 * compared the account and the next forgot it, one reversal took the closing
 * into account and the next did not. The rules now live here once, and a
 * writer states only what is particular to it: what it stores, which facts
 * identify a request, and which checks it makes.
 *
 *   — `recordOnce`: a field write replays as itself or not at all.
 *   — `postLedgerLines`: a line is posted where the closing says, always.
 *   — `reverseEntriesOf`: a record's lines are cancelled by their opposites.
 *
 * How a money document is voided, corrected and restored on top of these is
 * `documents/lineage.ts`. Internal to the package: nothing outside the
 * services writes the ledger.
 */

// ------------------------------------------------------------------ Replays

/**
 * The facts that make two requests the same write.
 *
 * The rule a writer follows when it names them: every fact the request decides
 * and the record stores, except free text, except what is derived from the
 * rest, and except what can be corrected later without voiding. Not only what
 * moves money — an expense's category and the motorcycle it is about reach no
 * ledger line and are compared all the same, because an id already spent on
 * one of them must not answer a correction with "duplicate".
 */
type MutationFacts = Readonly<Record<string, MutationFact>>;

interface RecordOnceSpec<Stored, Result> {
  /** The record this request's mutation id already wrote, or null. */
  readonly find: () => Promise<Stored | null>;
  /** The facts a stored record was written with. */
  readonly storedFacts: (stored: Stored) => MutationFacts;
  /**
   * The same facts, as this request would store them — after any settling the
   * write does, not as the request happens to spell them. A revenue sent as
   * PARTIAL for an amount at or above the target is stored FULL_DAY, so the
   * type is not a fact of the request; the amount it is settled from is.
   */
  readonly requestFacts: MutationFacts;
  /** The day the request is about, judged against the fleet's calendar. */
  readonly day: BusinessDay;
  /** What a replay answers. */
  readonly replay: (stored: Stored) => Result | Promise<Result>;
  /**
   * Judges and writes a request seen for the first time, with the operating
   * terms read before any transaction opened — so a void inside it reads its
   * moment from the clock, never from a query holding a row lock.
   */
  readonly write: (terms: OperatingTerms) => Promise<Result>;
  /**
   * Translates a unique violation that was not this request landing twice —
   * a second live record where only one may exist. Anything it does not
   * throw is rethrown as it came.
   */
  readonly refused?: (error: unknown) => Promise<void> | void;
}

export interface Recorded<Result> {
  readonly result: Result;
  /** True when the request had already been processed: the client can drop it. */
  readonly alreadyRecorded: boolean;
}

/**
 * Writes a field request once, however often and however concurrently it
 * arrives.
 *
 * The order is the contract. The mutation id is looked up first, so a replay
 * costs one indexed read and is answered even when its day has since become
 * "in the future" for a clock that was put back, or "before the start" for a
 * first day moved since. Only a request seen for the first time is judged
 * against the fleet's calendar — not ahead of today, not before its first
 * day — then written.
 *
 * A replay racing its twin passes that first look too. Whichever refusal the
 * loser meets — the mutation id's unique index, a "one live per day" index the
 * same request also violates, or a keyed refusal the twin caused (a correction
 * that waited on its twin's lock and found the record already voided, a
 * collection of everything still owed that found nothing left owing) — a
 * record now carrying this mutation id means the request was accepted, and it
 * is answered as a replay. Only when no record carries the id is the refusal
 * something else, for `refused` to name.
 *
 * Either way the stored facts are compared with the request's, all of them: an
 * id already spent on other figures is refused, never quietly answered as a
 * duplicate while the correction it carried disappears.
 */
export async function recordOnce<Stored, Result>(
  spec: RecordOnceSpec<Stored, Result>,
  now: Date = new Date(),
): Promise<Recorded<Result>> {
  const answerReplay = async (stored: Stored): Promise<Recorded<Result>> => {
    assertSameMutation(spec.storedFacts(stored), spec.requestFacts);
    return { result: await spec.replay(stored), alreadyRecorded: true };
  };

  const seen = await spec.find();
  if (seen) return answerReplay(seen);

  const [terms, start] = await Promise.all([operatingTerms(), activityStart()]);
  assertNotInTheFuture(spec.day, todayIn(terms, now));
  assertNotBeforeActivityStart(spec.day, start);

  try {
    return { result: await spec.write(terms), alreadyRecorded: false };
  } catch (error) {
    if (error instanceof AppError || isUniqueViolation(error)) {
      const landed = await spec.find();
      if (landed) return answerReplay(landed);
    }
    await spec.refused?.(error);
    throw error;
  }
}

// ------------------------------------------------------------------ Posting

/**
 * Posts the lines of one movement.
 *
 * The date comes from the closing, read inside the caller's transaction behind
 * its shared lock: a movement about a closed day is posted on the first open
 * day and keeps the day it is about in `occurredOn`. No writer can skip that
 * step, because no writer inserts a line any other way.
 *
 * The lines of one movement are about one day — the drafts carry it, and a
 * set that disagrees is a programming error rather than something to post.
 */
export async function postLedgerLines(
  tx: Prisma.TransactionClient,
  drafts: readonly DraftLedgerEntry[],
  actorId: string,
): Promise<void> {
  const [first] = drafts;
  if (!first) return;
  if (drafts.some((draft) => draft.date !== first.date)) {
    throw new Error("The lines of one movement must be about the same day");
  }

  // Shared: a posting waits for a count, never for another posting. Before the
  // closing's lock: a count holds the balances, then posts, and a closing
  // holds the closing lock and never the balances. The other way round the
  // two would wait on each other.
  await shareLockBalances(tx);
  const posting = await postingFor(tx, first.date);
  await tx.ledgerEntry.createMany({
    data: drafts.map((draft) => ({
      account: draft.account,
      amount: draft.amount,
      date: posting.date,
      occurredOn: posting.occurredOn,
      kind: draft.kind,
      note: draft.note ?? null,
      groupId: draft.groupId ?? null,
      reversesId: draft.reversesId ?? null,
      revenueId: draft.revenueId ?? null,
      expenseId: draft.expenseId ?? null,
      contributionId: draft.contributionId ?? null,
      repaymentId: draft.repaymentId ?? null,
      debtId: draft.debtId ?? null,
      saleId: draft.saleId ?? null,
      payoutId: draft.payoutId ?? null,
      cashCountId: draft.cashCountId ?? null,
      createdById: actorId,
    })),
  });
}

// ------------------------------------------------------------------ Reversing

/**
 * The record a set of ledger entries came from.
 *
 * Source-row ids document revenue, expense, contribution, repayment, debt,
 * sale, payout and a cash count. Transfers and manual adjustments have no
 * source row — they share a `groupId` instead, and that is how they reverse.
 */
export type LedgerSource =
  | { readonly revenueId: string }
  | { readonly expenseId: string }
  | { readonly contributionId: string }
  | { readonly repaymentId: string }
  | { readonly debtId: string }
  | { readonly saleId: string }
  | { readonly payoutId: string }
  | { readonly cashCountId: string }
  | { readonly groupId: string };

/**
 * Cancels what a record put in the ledger, by writing the opposite of it.
 *
 * Nothing is edited and nothing is deleted — the database refuses both — so a
 * correction is an addition like any other. The reversing entries are about
 * the day of the correction rather than the original's: a balance already
 * reported for a past date must not change afterwards, or every figure ever
 * read from this application becomes provisional. They are posted through
 * `postLedgerLines`, like every other line, so a correction about a day the
 * books were closed through meanwhile still lands on an open one.
 *
 * A cash count is the one record whose void names another day: the day that
 * was counted (`documents/cash-counts.ts`). Its gap brought the books of that
 * day to the drawer, so taking it back is about that day too — and a closing
 * still sends it to the first open day, as it does every other line.
 *
 * Entries already reversed are skipped, so calling this twice cannot double the
 * correction; the caller still refuses a second void, because a record voided
 * twice is a confused caller rather than an idempotent one.
 *
 * `note` is the void's reason, carried onto each reversal — for a transfer or
 * an adjustment the only place it is kept. `actorId` is who made the
 * correction, written on every reversing line.
 */
export async function reverseEntriesOf(
  tx: Prisma.TransactionClient,
  source: LedgerSource,
  correctionDay: BusinessDay,
  options: { readonly actorId: string; readonly note?: string },
): Promise<number> {
  const originals = await tx.ledgerEntry.findMany({
    where: { ...source, reversedBy: null, kind: { not: "REVERSAL" } },
    select: {
      id: true,
      account: true,
      amount: true,
      kind: true,
      note: true,
      groupId: true,
      revenueId: true,
      expenseId: true,
      contributionId: true,
      repaymentId: true,
      debtId: true,
      saleId: true,
      payoutId: true,
      cashCountId: true,
    },
  });

  await postLedgerLines(
    tx,
    originals.map((original) => {
      const reversal = draftReversalEntry(original, correctionDay);
      return options.note === undefined ? reversal : { ...reversal, note: options.note };
    }),
    options.actorId,
  );
  return originals.length;
}

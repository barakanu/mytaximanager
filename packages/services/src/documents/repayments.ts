import { type Prisma, prisma } from "@mtm/database";
import {
  type OperatingTerms,
  businessDayToDate,
  dateToBusinessDay,
  draftRepaymentEntry,
  repaymentCashFlow,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { type RepaymentInput, repaymentInputSchema } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import { snapshotDay } from "../audit/snapshot-values";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { type DebtRecord, REPAYMENT_SELECTION, getDebt, outstandingOn } from "./debt-balances";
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

/**
 * Money paid on a debt: a supplier paid back, or an advance collected from a
 * driver. A repayment is a money document of its own, recorded, corrected,
 * voided and restored like the others; what it leaves owing is read by the
 * one balance rule (`debt-balances.ts`).
 */

export interface RecordRepaymentResult {
  readonly debt: DebtRecord;
  readonly alreadyRecorded: boolean;
}

/**
 * How a repayment is voided: its debt locked first, in the same order a
 * repayment takes them, so a void and a collection racing each other queue
 * rather than deadlock. Never on a written-off advance: what was written off
 * is what was owed then, and a repayment taken back would change it.
 */
function repaymentVoid(id: string): VoidRules {
  return {
    lockFirst: async (tx) => {
      const target = await tx.repayment.findUnique({ where: { id }, select: { debtId: true } });
      if (target) await lockRow(tx, "debts", target.debtId);
    },
    judge: async (tx) => {
      const target = await tx.repayment.findUnique({
        where: { id },
        select: { debt: { select: { writtenOffAt: true } } },
      });
      if (target) assertNotWrittenOff(target.debt);
    },
  };
}

/** A written-off advance takes no repayment and loses none: the write-off is reverted first. */
function assertNotWrittenOff(debt: { readonly writtenOffAt: Date | null }): void {
  if (debt.writtenOffAt) {
    throw conflict("debt.writtenOff", "The advance is written off; revert the write-off first");
  }
}

/**
 * The one body that writes a repayment, for a first entry, a correction and a
 * revert alike.
 *
 * The debt row is locked, so two concurrent repayments cannot both pass the
 * outstanding check under Read Committed, and a void cannot slip between the
 * check and the write. A collection of everything still owed that waited on
 * the lock behind its own twin finds nothing left owing and is refused — and
 * `recordOnce` then finds the twin and answers the replay.
 */
export async function writeRepayment(
  tx: Prisma.TransactionClient,
  input: RepaymentInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<void> {
  await lockRow(tx, "debts", input.debtId);
  const debt = await tx.debt.findUnique({
    where: { id: input.debtId },
    select: { type: true, contractedOn: true, voidedAt: true, writtenOffAt: true },
  });
  if (!debt) throw notFound("debt.one");
  if (debt.voidedAt) throw conflict("correction.alreadyVoided", "Debt already voided");
  assertNotWrittenOff(debt);

  // Money back before the money went out would put cash in the box on days
  // the advance did not exist yet.
  const opened = dateToBusinessDay(debt.contractedOn);
  if (input.date < opened) {
    throw invalidInput(
      "debt.repaymentBeforeOpened",
      `Repayment dated ${input.date} precedes the debt opened on ${opened}`,
      { day: opened },
    );
  }

  const outstanding = await outstandingOn(tx, input.debtId);
  if (input.amount > outstanding) {
    throw conflict(
      "debt.exceedsOutstanding",
      `Repayment of ${input.amount} exceeds the ${outstanding} still owed`,
      { outstanding },
    );
  }

  const repayment = await tx.repayment.create({
    data: {
      debtId: input.debtId,
      date: businessDayToDate(input.date),
      amount: input.amount,
      account: input.account,
      note: input.note ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: { id: true },
  });

  // A liability's repayment pays the box; collecting a driver advance fills it.
  await postLedgerLines(
    tx,
    [
      draftRepaymentEntry({
        id: repayment.id,
        date: input.date,
        amount: input.amount,
        account: input.account,
        cashFlow: repaymentCashFlow(debt.type),
      }),
    ],
    actor.id,
  );
  await recordSuccession(tx, "repayment", repayment.id, actor.id, lineage);
}

/** What a stored repayment is compared on when its mutation id comes back. */
export const REPAYMENT_FACTS = {
  debtId: true,
  date: true,
  amount: true,
  account: true,
  correctsId: true,
  lineageId: true,
} satisfies Prisma.RepaymentSelect;

type RepaymentFacts = Prisma.RepaymentGetPayload<{ select: typeof REPAYMENT_FACTS }>;

/**
 * The facts that make two repayment writes the same one: the same debt, day,
 * amount and account. Stated once, for `repaymentOnce` and for the operation
 * that collects an advance out of the day's takings (`retention.ts`).
 */
export function storedRepaymentFacts(stored: RepaymentFacts) {
  return {
    debtId: stored.debtId,
    date: stored.date,
    amount: stored.amount,
    account: stored.account,
  };
}

/** The same facts, as a request would store them. */
export function requestRepaymentFacts(input: RepaymentInput) {
  return { debtId: input.debtId, date: input.date, amount: input.amount, account: input.account };
}

/**
 * A repayment write, once however often it arrives. One mutation id, one
 * repayment: the same debt, day, amount and account — and, for a successor,
 * the same place in its lineage. Answers the debt it was paid on.
 */
async function repaymentOnce(
  input: RepaymentInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<void>,
): Promise<RecordRepaymentResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.repayment.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: REPAYMENT_FACTS,
      }),
    storedFacts: (stored) => ({
      ...storedRepaymentFacts(stored),
      ...storedSuccession(stored, succession),
    }),
    requestFacts: { ...requestRepaymentFacts(input), ...succession },
    day: input.date,
    replay: (stored) => getDebt(stored.debtId),
    write: async (terms) => {
      await prisma.$transaction((tx) => write(tx, terms));
      return getDebt(input.debtId);
    },
  });
  return { debt: result, alreadyRecorded };
}

export async function recordRepayment(
  input: RepaymentInput,
  actor: Actor,
): Promise<RecordRepaymentResult> {
  await assertFleetManager(actor);
  return repaymentOnce(input, {}, (tx) => writeRepayment(tx, input, actor));
}

/**
 * Voids a repayment.
 *
 * The debt's outstanding balance rights itself: it is the initial amount less
 * the live repayments, computed on every read, so there is no stored figure
 * that could be left disagreeing with the rows behind it.
 */
export async function voidRepayment(
  repaymentId: string,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({
    ...repaymentVoid(repaymentId),
    document: "repayment",
    id: repaymentId,
    reason,
    actorId: actor.id,
  });
}

/** Replaces a live repayment with corrected facts under the same lineage. */
export async function correctRepayment(
  repaymentId: string,
  input: RepaymentInput,
  reason: string,
  actor: Actor,
): Promise<RecordRepaymentResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return repaymentOnce(input, { correctsId: repaymentId }, async (tx, terms) => {
    await lockRow(tx, "debts", input.debtId);
    const lineage = await correctionOf(tx, {
      ...repaymentVoid(repaymentId),
      document: "repayment",
      id: repaymentId,
      reason: changeReason,
      actorId: actor.id,
      terms,
      // Behind the repayment's lock: only the debt locked above may be
      // corrected here, or a request naming another debt would void a
      // repayment on a debt nobody locked and move it across.
      judge: async (inner) => {
        const target = await inner.repayment.findUnique({
          where: { id: repaymentId },
          select: { debtId: true },
        });
        if (target?.debtId !== input.debtId) throw notFound("debt.repayment");
      },
    });
    await writeRepayment(tx, input, actor, lineage);
  });
}

/**
 * Writes a repayment of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. Judged like any repayment: a debt voided since, or
 * paid off since, refuses it.
 */
export async function restoreRepayment(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordRepaymentResult> {
  await assertFleetManager(actor);
  const input = restoredInput(repaymentInputSchema, {
    clientMutationId,
    debtId: snapshot.debtId,
    date: snapshotDay(snapshot.date),
    amount: snapshot.amount,
    account: snapshot.account,
    note: snapshot.note,
  });
  return repaymentOnce(input, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "repayment",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: repaymentVoid,
    });
    await writeRepayment(tx, input, actor, lineage);
  });
}

const REPAYMENT_RECORD_SELECTION = {
  ...REPAYMENT_SELECTION,
  debt: {
    select: {
      id: true,
      type: true,
      counterparty: true,
      contractedOn: true,
      driver: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.RepaymentSelect;

type RepaymentRecord = Prisma.RepaymentGetPayload<{ select: typeof REPAYMENT_RECORD_SELECTION }>;

export async function getRepayment(id: string): Promise<RepaymentRecord> {
  const row = await prisma.repayment.findUnique({
    where: { id },
    select: REPAYMENT_RECORD_SELECTION,
  });
  if (!row) throw notFound("debt.repayment");
  return row;
}

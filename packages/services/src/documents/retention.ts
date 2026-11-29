import { type Prisma, prisma } from "@mtm/database";
import {
  AppError,
  type MutationFact,
  conflict,
  invalidInput,
  mutationReused,
} from "@mtm/domain/errors";
import type { Retention } from "@mtm/domain";
import type {
  RepaymentInput,
  RevenueInput,
  RevenueWithRetentionInput,
} from "@mtm/domain/validation";
import { recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow, shareLockRow } from "../shared/locks";
import { derivedMutationId } from "../shared/mutation-ids";
import {
  REPAYMENT_FACTS,
  requestRepaymentFacts,
  storedRepaymentFacts,
  writeRepayment,
} from "./repayments";
import {
  REVENUE_SELECTION,
  type RecordRevenueResult,
  driverOnDuty,
  judgedMotorcycle,
  requestRevenueFacts,
  secondEntryForDay,
  storedRevenueFacts,
  writeRevenue,
} from "./revenues";

/**
 * A day's takings with an advance collected out of them.
 *
 * The driver hands over the day's money and part of what they owe; the device
 * queues one operation (`revenue_with_retention`), and it is written as two
 * records — the revenue, and a repayment of the advance — in one transaction,
 * or neither. Each is its own record afterwards: corrected, voided and
 * restored through its own document, like any other revenue or repayment.
 *
 * Each record needs a mutation id of its own. The revenue keeps the
 * operation's, so the takings replay exactly as a plain entry would; the
 * repayment's is derived from it (`retentionMutationId`), so it is the same on
 * every replay, and the retention of a recorded revenue can be found from the
 * revenue alone.
 *
 * Lock order: the motorcycle (shared, as every takings write holds it), then
 * the debt, both before the first ledger line. A collection holds the debt,
 * then posts; a driver who leaves holds the driver, then each advance written
 * off; nothing holds a debt and then waits for a motorcycle. Taking the debt
 * before posting means this operation never waits on a row while it holds
 * the closing's shared lock (`postingFor`): a closing queued for that lock,
 * and a collection on the same advance queued behind the closing, would wait
 * on each other until the deadlock detector reordered them.
 */

/** The mutation id of the repayment written with the takings that carry `revenueMutationId`. */
export function retentionMutationId(revenueMutationId: string): string {
  return derivedMutationId(`retention:${revenueMutationId}`);
}

/** The retention half of the facts, named apart from the revenue's own day and amount. */
function retentionFacts(facts: Readonly<Record<string, MutationFact>>) {
  return {
    retentionDebtId: facts.debtId,
    retentionDate: facts.date,
    retentionAmount: facts.amount,
    retentionAccount: facts.account,
  };
}

/**
 * The two inputs one operation carries: the takings, under the operation's own
 * mutation id, and the repayment, dated the same day, into the account the
 * retention names — cash box or maintenance fund.
 */
function split(input: RevenueWithRetentionInput): {
  readonly revenue: RevenueInput;
  readonly repayment: RepaymentInput;
} {
  const { retention, ...revenue } = input;
  return {
    revenue,
    repayment: {
      clientMutationId: retentionMutationId(input.clientMutationId),
      debtId: retention.debtId,
      date: input.date,
      amount: retention.amount,
      account: retention.account,
      note: null,
    },
  };
}

/**
 * The advance is one this day's rider owes: a driver's advance, and theirs.
 * Takings are attributed to whoever was on duty that day (`driverOnDuty`), so
 * a retention for anyone else's advance would put one driver's money on
 * another's debt.
 */
async function assertTheDriversAdvance(
  tx: Prisma.TransactionClient,
  input: RevenueWithRetentionInput,
): Promise<void> {
  const debt = await tx.debt.findUnique({
    where: { id: input.retention.debtId },
    select: { type: true, driverId: true },
  });
  const rider = await driverOnDuty(tx, input.motorcycleId, input.date);
  if (
    !debt ||
    (debt.type !== "DRIVER_LOAN" && debt.type !== "DRIVER_ARREARS") ||
    rider === null ||
    debt.driverId !== rider
  ) {
    throw invalidInput(
      "retention.notTheDriversAdvance",
      "The advance is not owed by the driver on duty that day",
    );
  }
}

/**
 * A repayment's refusal, said about the retention: the card that shows it is
 * a day's takings, and "the repayment" there is the part carved out of them.
 * Anything else is left as it came.
 */
function retentionRefusal(error: unknown): void {
  if (!(error instanceof AppError)) return;
  switch (error.messageKey) {
    case "debt.exceedsOutstanding":
      throw conflict("retention.exceedsOutstanding", error.message, error.params);
    case "debt.writtenOff":
    case "correction.alreadyVoided":
      throw conflict("retention.advanceClosed", error.message);
    case "debt.repaymentBeforeOpened":
      throw invalidInput("retention.beforeAdvance", error.message, error.params);
  }
}

/**
 * Records a day's takings and the advance collected out of them, once
 * however often the operation arrives.
 *
 * A replay compares both records' facts with the request's; a mutation id
 * spent on other figures — another amount, another advance — is refused. The
 * takings are judged before the transaction as a plain entry is, so a refusal
 * costs no lock, and everything again inside it.
 */
export async function recordRevenueWithRetention(
  input: RevenueWithRetentionInput,
  actor: Actor,
): Promise<RecordRevenueResult> {
  await assertFleetManager(actor);
  const parts = split(input);
  let number: number | null = null;

  const { result, alreadyRecorded } = await recordOnce({
    find: async () => {
      const revenue = await prisma.revenue.findUnique({
        where: { clientMutationId: parts.revenue.clientMutationId },
        select: REVENUE_SELECTION,
      });
      const repayment = await prisma.repayment.findUnique({
        where: { clientMutationId: parts.repayment.clientMutationId },
        select: REPAYMENT_FACTS,
      });
      return revenue || repayment ? { revenue, repayment } : null;
    },
    // One without the other is not this operation: its facts are missing,
    // and the comparison refuses it.
    storedFacts: ({ revenue, repayment }) => ({
      ...(revenue ? storedRevenueFacts(revenue) : {}),
      ...retentionFacts(repayment ? storedRepaymentFacts(repayment) : {}),
    }),
    requestFacts: {
      ...requestRevenueFacts(parts.revenue),
      ...retentionFacts(requestRepaymentFacts(parts.repayment)),
    },
    day: input.date,
    replay: ({ revenue }) => {
      if (!revenue) throw mutationReused();
      return revenue;
    },
    write: async () => {
      number = (await judgedMotorcycle(prisma, parts.revenue)).number;
      return prisma.$transaction(async (tx) => {
        await shareLockRow(tx, "motorcycles", input.motorcycleId);
        await lockRow(tx, "debts", input.retention.debtId);
        await assertTheDriversAdvance(tx, input);
        const revenue = await writeRevenue(tx, parts.revenue, actor);
        await writeRepayment(tx, parts.repayment, actor);
        return revenue;
      });
    },
    refused: async (error) => {
      await secondEntryForDay(error, parts.revenue, number);
      retentionRefusal(error);
    },
  });
  return { revenue: result, alreadyRecorded };
}

/** A repayment written with a day's takings, as its lineage stands now. */
interface WrittenWith {
  readonly repaymentId: string;
  readonly debtId: string;
  readonly amount: number;
  readonly account: Retention["account"];
}

/**
 * Everything a day's riders paid back on their advances, for the day's card
 * to read back beside the takings.
 *
 * With the takings ("+ 2 000 de remboursement"), by revenue id: found through
 * the two lineages rather than stored on either row. The repayment was
 * written beside the lineage's first takings, under a mutation id derived
 * from theirs, and each record is corrected apart afterwards; so the takings
 * corrected since still show the repayment that came with them, a repayment
 * corrected since shows its live figure, and one voided since shows nothing.
 *
 * On their own, added up by driver: a collection recorded from the advance's
 * page or the day's card, into either account — every live repayment of a
 * driver's advance dated `date` that was not written with one of `revenues`,
 * the day's live takings. A repayment written with the takings of another day
 * and moved to this one by a correction counts as on its own here, and still
 * reads beside the takings it came with.
 */
export async function advancesCollectedOn(
  date: Date,
  revenues: readonly { readonly id: string; readonly lineageId: string }[],
): Promise<{
  readonly withTakings: Map<string, Retention>;
  readonly apartByDriver: Map<string, number>;
}> {
  const written = await repaymentsWrittenWith(revenues);
  const withTakings = new Map<string, Retention>(
    [...written].map(([revenueId, { debtId, amount, account }]) => [
      revenueId,
      { debtId, amount, account },
    ]),
  );
  const apart = await prisma.repayment.findMany({
    where: {
      date,
      voidedAt: null,
      id: { notIn: [...written.values()].map((one) => one.repaymentId) },
      debt: { type: { in: ["DRIVER_LOAN", "DRIVER_ARREARS"] }, driverId: { not: null } },
    },
    select: { amount: true, debt: { select: { driverId: true } } },
  });
  const apartByDriver = new Map<string, number>();
  for (const { amount, debt } of apart) {
    if (debt.driverId === null) continue;
    apartByDriver.set(debt.driverId, (apartByDriver.get(debt.driverId) ?? 0) + amount);
  }
  return { withTakings, apartByDriver };
}

async function repaymentsWrittenWith(
  revenues: readonly { readonly id: string; readonly lineageId: string }[],
): Promise<Map<string, WrittenWith>> {
  const found = new Map<string, WrittenWith>();
  if (revenues.length === 0) return found;
  const lineages = await prisma.revenue.findMany({
    where: { lineageId: { in: revenues.map((revenue) => revenue.lineageId) } },
    select: { lineageId: true, clientMutationId: true },
  });
  const revenueLineageOf = new Map(
    lineages.map((row) => [retentionMutationId(row.clientMutationId), row.lineageId]),
  );
  const written = await prisma.repayment.findMany({
    where: { clientMutationId: { in: [...revenueLineageOf.keys()] } },
    select: { clientMutationId: true, lineageId: true },
  });
  if (written.length === 0) return found;
  const live = await prisma.repayment.findMany({
    where: { lineageId: { in: written.map((row) => row.lineageId) }, voidedAt: null },
    select: { id: true, lineageId: true, debtId: true, amount: true, account: true },
  });
  const revenueOf = new Map(revenues.map((revenue) => [revenue.lineageId, revenue.id]));
  for (const row of written) {
    const repayment = live.find((candidate) => candidate.lineageId === row.lineageId);
    const revenueId = revenueOf.get(revenueLineageOf.get(row.clientMutationId) ?? "");
    if (repayment && revenueId) {
      found.set(revenueId, {
        repaymentId: repayment.id,
        debtId: repayment.debtId,
        amount: repayment.amount,
        account: repayment.account,
      });
    }
  }
  return found;
}

/**
 * The repayment collected with these takings, for the revenue's own page:
 * the part of the money handed over that paid an advance back, and the
 * advance, each a way to its own page. `null` when none was, or when it has
 * been voided since.
 */
export async function repaymentCollectedWith(revenue: {
  readonly id: string;
  readonly lineageId: string;
}) {
  const written = (await repaymentsWrittenWith([revenue])).get(revenue.id);
  if (!written) return null;
  return prisma.repayment.findUnique({
    where: { id: written.repaymentId },
    select: {
      id: true,
      amount: true,
      debt: {
        select: {
          id: true,
          type: true,
          counterparty: true,
          driver: { select: { id: true, name: true, status: true } },
        },
      },
    },
  });
}

/**
 * The takings a repayment was collected out of, for the repayment's own page:
 * the inverse of `repaymentCollectedWith`, and `null` for a repayment
 * recorded on its own.
 *
 * The derived mutation id cannot be read backwards, so the takings are found
 * forwards: the revenues dated on a day the repayment's lineage was ever
 * dated on (its first record carries the takings' own day), whichever one's
 * derived id is a mutation id of that lineage. Then the lineage's live
 * record, so takings corrected since are the ones named; takings voided
 * since name nothing.
 */
export async function takingsCollectedFrom(repayment: { readonly lineageId: string }) {
  const lineage = await prisma.repayment.findMany({
    where: { lineageId: repayment.lineageId },
    select: { clientMutationId: true, date: true },
  });
  const mutationIds = new Set(lineage.map((row) => row.clientMutationId));
  const candidates = await prisma.revenue.findMany({
    where: { date: { in: lineage.map((row) => row.date) } },
    select: { lineageId: true, clientMutationId: true },
  });
  const source = candidates.find((candidate) =>
    mutationIds.has(retentionMutationId(candidate.clientMutationId)),
  );
  if (!source) return null;
  return prisma.revenue.findFirst({
    where: { lineageId: source.lineageId, voidedAt: null },
    select: {
      id: true,
      date: true,
      amount: true,
      motorcycle: { select: { id: true, number: true } },
    },
  });
}

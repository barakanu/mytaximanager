import { type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type OperatingTerms,
  type RevenueForPerformance,
  type TakingsCost,
  businessDayToDate,
  dateToBusinessDay,
  dayOfWeek,
  draftRevenueEntries,
  isInService,
  prepareRevenue,
} from "@mtm/domain";
import { DomainRefusal, conflict, invalidInput, notFound, refusedInput } from "@mtm/domain/errors";
import {
  type RevenueInput,
  type RevenueWithTakingsCostInput,
  revenueInputSchema,
} from "@mtm/domain/validation";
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
import { termsInForce } from "../fleet/motorcycle-terms";
import { weekInForce } from "../fleet/working-weeks";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { dayRange } from "../shared/day-window";
import { shareLockRow } from "../shared/locks";
import { derivedMutationId } from "../shared/mutation-ids";
import { arrearsOnVoid, openArrears } from "./arrears";
import {
  type TakingsForCost,
  takingsCostOf,
  takingsCostOnVoid,
  writeTakingsCost,
} from "./takings-cost";

/**
 * Recording a day's takings.
 *
 * Two properties govern this module:
 *
 *   — **idempotence**: the same request replayed never creates a duplicate. The
 *     manager's device works offline and replays its queue when the connection
 *     returns, sometimes more than once for the same operation.
 *   — **atomicity**: the revenue row and its ledger entries are written in a
 *     single transaction. A revenue without entries would falsify the balance;
 *     entries without a revenue would make it inexplicable.
 */

export const REVENUE_SELECTION = {
  id: true,
  date: true,
  amount: true,
  type: true,
  reason: true,
  target: true,
  cashShare: true,
  maintenanceShare: true,
  note: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  motorcycle: { select: { id: true, number: true, make: true } },
  driver: { select: { id: true, name: true } },
  arrearsDebt: { select: { id: true, initialAmount: true } },
  takingsCost: {
    select: {
      id: true,
      amount: true,
      category: true,
      description: true,
      account: true,
      voidedAt: true,
    },
  },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, sizeBytes: true },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.RevenueSelect;

export type RevenueRecord = Prisma.RevenueGetPayload<{ select: typeof REVENUE_SELECTION }>;

export interface RecordRevenueResult {
  readonly revenue: RevenueRecord;
  /** True when the request had already been processed: the client can drop it. */
  readonly alreadyRecorded: boolean;
}

/**
 * The driver on duty on a motorcycle on a given day.
 *
 * Takings are attributed to whoever was riding that day, not to today's rider:
 * reassignments are frequent, and history must stay accurate afterwards. A
 * rider suspended that day was not on duty, and nothing is attributed to them.
 *
 * The twin of the domain's `driverOnDutyOn`, which the day's expectation reads
 * from the calendar: asked of the database here, inside the write's own
 * transaction, rather than by loading the fleet's periods. A test holds the two
 * to the same answer over rides and suspensions that start, end and touch
 * (`tests/documents/driver-on-duty-twin.test.ts`).
 */
export async function driverOnDuty(
  client: Prisma.TransactionClient,
  motorcycleId: string,
  day: BusinessDay,
): Promise<string | null> {
  const date = businessDayToDate(day);
  const covering = { startsOn: { lte: date }, OR: [{ endsOn: null }, { endsOn: { gte: date } }] };
  const assignment = await client.assignment.findFirst({
    where: { motorcycleId, ...covering },
    select: { driverId: true },
    orderBy: { startsOn: "desc" },
  });
  if (!assignment) return null;
  const suspended = await client.driverSuspension.count({
    where: { driverId: assignment.driverId, voidedAt: null, ...covering },
  });
  return suspended > 0 ? null : assignment.driverId;
}

/**
 * The motorcycle an entry is for, with the entry judged against it.
 *
 * Refuses a motorcycle out of service on the day, and an entry its terms on
 * that day do not allow; answers the split frozen on the row. The terms are
 * the day's, not today's: a day typed late is judged against what was asked
 * of it then.
 */
export async function judgedMotorcycle(client: Prisma.TransactionClient, input: RevenueInput) {
  // One after the other: inside a transaction the client is one connection.
  const motorcycle = await client.motorcycle.findUnique({
    where: { id: input.motorcycleId },
    select: { id: true, number: true, enteredServiceOn: true, leftServiceOn: true },
  });
  const terms = await termsInForce(input.date, [input.motorcycleId], client);
  if (!motorcycle) throw notFound("motorcycle.one");
  const onTheDay = terms.get(motorcycle.id);
  if (!onTheDay) throw notFound("motorcycleTerms.one");

  const window = {
    enteredServiceOn: motorcycle.enteredServiceOn
      ? dateToBusinessDay(motorcycle.enteredServiceOn)
      : null,
    leftServiceOn: motorcycle.leftServiceOn ? dateToBusinessDay(motorcycle.leftServiceOn) : null,
  };
  if (!isInService(window, input.date)) {
    throw invalidInput(
      "validation.notInService",
      `Motorcycle ${motorcycle.number} was not in service on ${input.date}`,
      { number: motorcycle.number },
    );
  }

  // The driver's day and a rest day owe no target: takings typed there are
  // collected with nothing to fall short of.
  const week = await weekInForce(input.date, client);
  const owesTarget = week.kinds[dayOfWeek(input.date)] === "DUE";

  try {
    const prepared = prepareRevenue(
      { amount: input.amount, type: input.type, reason: input.reason ?? null, note: input.note },
      { dailyTarget: onTheDay.dailyTarget, maintenanceShare: onTheDay.maintenanceShare },
      owesTarget,
    );
    return { ...motorcycle, prepared, owesTarget };
  } catch (error) {
    if (error instanceof DomainRefusal) throw refusedInput(error);
    throw error;
  }
}

// -------------------------------------------------------------------- Writing

/**
 * How a revenue is voided: its motorcycle held first, as every takings write
 * holds it. A shortfall owed from it, and a cost paid from it, go with it.
 */
function revenueVoid(id: string): VoidRules {
  const arrears = arrearsOnVoid();
  const cost = takingsCostOnVoid();
  return {
    lockFirst: async (tx) => {
      const target = await tx.revenue.findUnique({ where: { id }, select: { motorcycleId: true } });
      if (target) await shareLockRow(tx, "motorcycles", target.motorcycleId);
    },
    judge: async (tx, revenue) => {
      await arrears.judge?.(tx, revenue);
    },
    afterVoid: async (tx, revenue, by) => {
      await arrears.afterVoid?.(tx, revenue, by);
      await cost.afterVoid?.(tx, revenue, by);
    },
  };
}

/**
 * The one body that writes a day's takings, for a first entry, a correction
 * and a revert alike: judged against its motorcycle behind a share lock — an
 * edit of its service dates or target cannot land between the judgement and
 * the write — attributed to whoever rode that day, posted, and, for a
 * successor, recorded in the trail.
 */
export async function writeRevenue(
  tx: Prisma.TransactionClient,
  input: RevenueInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<RevenueRecord> {
  await shareLockRow(tx, "motorcycles", input.motorcycleId);
  const { prepared, owesTarget } = await judgedMotorcycle(tx, input);
  const driverId = await driverOnDuty(tx, input.motorcycleId, input.date);
  const arrearsDebtId = await openArrears(tx, input, actor, driverId, owesTarget, prepared);

  const revenue = await tx.revenue.create({
    data: {
      date: businessDayToDate(input.date),
      motorcycleId: input.motorcycleId,
      driverId,
      amount: prepared.amount,
      type: prepared.type,
      reason: input.reason ?? null,
      target: prepared.target,
      cashShare: prepared.cashShare,
      maintenanceShare: prepared.maintenanceShare,
      note: input.note ?? null,
      arrearsDebtId,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: REVENUE_SELECTION,
  });

  await postLedgerLines(
    tx,
    draftRevenueEntries({
      id: revenue.id,
      date: input.date,
      cashShare: prepared.cashShare,
      maintenanceShare: prepared.maintenanceShare,
    }),
    actor.id,
  );
  await recordSuccession(tx, "revenue", revenue.id, actor.id, lineage);
  return revenue;
}

/**
 * The facts that make two takings writes the same one: the same motorcycle,
 * day, amount and shortfall reason. Stated once, for `revenueOnce` and for the
 * operation that writes takings with a retention (`retention.ts`).
 */
export function storedRevenueFacts(stored: RevenueRecord) {
  const cost = stored.takingsCost?.voidedAt ? null : stored.takingsCost;
  return {
    motorcycleId: stored.motorcycle.id,
    date: stored.date,
    amount: stored.amount,
    reason: stored.reason,
    arrears: stored.arrearsDebt?.initialAmount ?? null,
    takingsCostCategory: cost?.category ?? null,
    takingsCostAmount: cost?.amount ?? null,
  };
}

/** The same facts, as a request would store them. */
export function requestRevenueFacts(input: RevenueInput, cost?: TakingsCost | null) {
  return {
    motorcycleId: input.motorcycleId,
    date: input.date,
    amount: input.amount,
    reason: input.reason ?? null,
    arrears: input.arrears ?? null,
    takingsCostCategory: cost?.category ?? null,
    takingsCostAmount: cost?.amount ?? null,
  };
}

/**
 * A takings write, once however often it arrives.
 *
 * One mutation id, one day's takings: the same motorcycle, day, amount and
 * shortfall reason — and, for a successor, the same place in its lineage. The
 * reason is compared because it is the manager's judgement, not arithmetic —
 * `isPlannedStandDown` moves the adjusted target in the performance report, so
 * a corrected reason is a corrected figure. The target and the two shares are
 * derived from the amount and the motorcycle's frozen terms; the note is free
 * text; and the type is settled inside the write against the frozen target, so
 * what the request sent is not necessarily what was stored.
 *
 * Judged once before the transaction, so a refusal costs no lock, and again
 * inside it (`writeRevenue`).
 */
async function revenueOnce(
  input: RevenueInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<RevenueRecord>,
  cost: TakingsCost | null = null,
): Promise<RecordRevenueResult> {
  let number: number | null = null;
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.revenue.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: REVENUE_SELECTION,
      }),
    storedFacts: (stored) => ({
      ...storedRevenueFacts(stored),
      ...storedSuccession(stored, succession),
    }),
    requestFacts: { ...requestRevenueFacts(input, cost), ...succession },
    day: input.date,
    replay: (stored) => stored,
    write: async (terms) => {
      number = (await judgedMotorcycle(prisma, input)).number;
      return prisma.$transaction((tx) => write(tx, terms));
    },
    refused: (error) => secondEntryForDay(error, input, number),
  });
  return { revenue: result, alreadyRecorded };
}

/**
 * A live revenue already stands for that motorcycle that day. Not a replay but
 * a second entry: the existing row is handed back, for the interface to offer
 * a correction rather than stacking another one — with its amount, so a
 * queued entry refused for this is shown on the device beside the figure the
 * books already hold. A row voided between the refusal and this read leaves
 * nothing to show beside it.
 */
export async function secondEntryForDay(
  error: unknown,
  input: RevenueInput,
  number: number | null,
): Promise<void> {
  if (!isUniqueViolation(error, "revenues_one_live_per_motorcycle_day")) return;
  const existing = await prisma.revenue.findFirst({
    where: {
      motorcycleId: input.motorcycleId,
      date: businessDayToDate(input.date),
      voidedAt: null,
    },
    select: REVENUE_SELECTION,
  });
  const shown = number ?? existing?.motorcycle.number ?? 0;
  throw conflict(
    "validation.revenueAlreadyRecorded",
    `A revenue already exists for motorcycle ${shown} on ${input.date}`,
    { number: shown, ...(existing ? { recordedAmount: existing.amount } : {}) },
    existing,
  );
}

function costSide(revenue: RevenueRecord, input: RevenueInput): TakingsForCost {
  return {
    id: revenue.id,
    clientMutationId: revenue.clientMutationId,
    day: input.date,
    motorcycleId: input.motorcycleId,
    earned: input.amount,
  };
}

async function writtenWithCost(
  tx: Prisma.TransactionClient,
  written: RevenueRecord,
): Promise<RevenueRecord> {
  return tx.revenue.findUniqueOrThrow({ where: { id: written.id }, select: REVENUE_SELECTION });
}

export async function recordRevenue(
  input: RevenueInput,
  actor: Actor,
): Promise<RecordRevenueResult> {
  await assertFleetManager(actor);
  return revenueOnce(input, {}, (tx) => writeRevenue(tx, input, actor));
}

/**
 * A day's takings and the cost the driver paid out of them before the handover.
 *
 * One mutation, one transaction: the takings at what the day earned, and the
 * expense that took the cost out of the same accounts, so the drawer holds
 * the notes. Replaying it asks for the same cost; a different amount is a
 * different operation.
 */
export async function recordRevenueWithTakingsCost(
  input: RevenueWithTakingsCostInput,
  actor: Actor,
): Promise<RecordRevenueResult> {
  await assertFleetManager(actor);
  const { takingsCost, ...revenue } = input;
  return revenueOnce(
    revenue,
    {},
    async (tx) => {
      const written = await writeRevenue(tx, revenue, actor);
      await writeTakingsCost(tx, costSide(written, revenue), takingsCost, actor);
      return writtenWithCost(tx, written);
    },
    takingsCost,
  );
}

/**
 * Voids a revenue.
 *
 * The row is never deleted: it is flagged as void and its entries are offset by
 * their opposites, dated the day of the correction. A balance already reported
 * for a past date therefore stays unchanged, and the journal keeps the trace of
 * both the mistake and its correction.
 */
export async function voidRevenue(revenueId: string, reason: string, actor: Actor): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({
    ...revenueVoid(revenueId),
    document: "revenue",
    id: revenueId,
    reason,
    actorId: actor.id,
  });
}

/**
 * Replaces a live revenue with corrected facts under the same lineage.
 *
 * The old row is voided and a successor is written with a fresh mutation id —
 * the ledger stays append-only, and the audit trail records CORRECT with the
 * manager's reason. Replaying the same mutation id answers as a duplicate.
 */
export async function correctRevenue(
  revenueId: string,
  input: RevenueInput,
  reason: string,
  actor: Actor,
  /**
   * What happens to the cost the day paid from its takings.
   *
   * `carry` (a plain correction, and a correction queued before this existed)
   * writes the predecessor's cost onto the successor. Naming a cost replaces
   * it. `drop` removes it. Omitting it would void the expense and leave the
   * drawer the cost higher.
   */
  follow: TakingsCost | "drop" | "carry" = "carry",
): Promise<RecordRevenueResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  const cost =
    follow === "carry" ? await takingsCostOf(revenueId) : follow === "drop" ? null : follow;
  return revenueOnce(
    input,
    { correctsId: revenueId },
    async (tx, terms) => {
      // The day's motorcycle first, as `writeRevenue` holds it: the record being
      // replaced may be about another one, held next by its void.
      await shareLockRow(tx, "motorcycles", input.motorcycleId);
      if (input.arrears != null) {
        const current = await tx.revenue.findUnique({
          where: { id: revenueId },
          select: { clientMutationId: true },
        });
        const collected =
          current === null
            ? null
            : await tx.repayment.findUnique({
                where: {
                  clientMutationId: derivedMutationId(`retention:${current.clientMutationId}`),
                },
                select: { voidedAt: true },
              });
        if (collected && collected.voidedAt === null) {
          throw invalidInput(
            "debt.arrearsNotWithRetention",
            "A shortfall is not owed out of takings that already collected a debt",
          );
        }
      }
      const lineage = await correctionOf(tx, {
        ...revenueVoid(revenueId),
        document: "revenue",
        id: revenueId,
        reason: changeReason,
        actorId: actor.id,
        terms,
      });
      const written = await writeRevenue(tx, input, actor, lineage);
      if (cost) await writeTakingsCost(tx, costSide(written, input), cost, actor);
      return writtenWithCost(tx, written);
    },
    cost,
  );
}

/**
 * Writes a revenue of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. The mutation id is the revert's own, derived from the
 * event it undoes.
 */
export async function restoreRevenue(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordRevenueResult> {
  await assertFleetManager(actor);
  const debtId = typeof snapshot.arrearsDebtId === "string" ? snapshot.arrearsDebtId : null;
  const owed = debtId
    ? await prisma.debt.findUnique({ where: { id: debtId }, select: { initialAmount: true } })
    : null;
  const input = restoredInput(revenueInputSchema, {
    clientMutationId,
    motorcycleId: snapshot.motorcycleId,
    date: snapshotDay(snapshot.date),
    amount: snapshot.amount,
    type: snapshot.type,
    reason: snapshot.reason,
    note: snapshot.note,
    ...(owed ? { arrears: owed.initialAmount } : {}),
  });
  // The snapshot's own takings, not the row the revert just voided: after a
  // correction the live row is the successor, and copying its cost would
  // restore the wrong expense.
  const fromId = typeof snapshot.id === "string" ? snapshot.id : null;
  const cost = fromId ? await takingsCostOf(fromId) : null;
  return revenueOnce(
    input,
    { lineageId },
    async (tx, terms) => {
      const lineage = await restorationOf(tx, {
        document: "revenue",
        lineageId,
        reason,
        actorId: actor.id,
        terms,
        rules: revenueVoid,
      });
      const written = await writeRevenue(tx, input, actor, lineage);
      if (cost) await writeTakingsCost(tx, costSide(written, input), cost, actor);
      return writtenWithCost(tx, written);
    },
    cost,
  );
}

// -------------------------------------------------------------------- Reading

export async function getRevenue(id: string): Promise<RevenueRecord> {
  const row = await prisma.revenue.findUnique({ where: { id }, select: REVENUE_SELECTION });
  if (!row) throw notFound("ledgerKind.REVENUE");
  return row;
}

/**
 * Live revenues of a period, shaped for the performance calculation.
 *
 * Left as rows. On the demo books as they stood then (362 takings over nine
 * months) a quarter of them is a seq scan under a millisecond
 * (`EXPLAIN ANALYZE`, 2026-11-01), and
 * `lastEntryReceivedAt` already uses `revenues_fleetId_createdAt_idx`.
 * Folding the figures into SQL, or collapsing `/today`'s parallel reads,
 * would have to match the domain arithmetic exactly, and nothing measured
 * asked for it.
 */
export async function revenuesForPerformance(
  from: BusinessDay,
  to: BusinessDay,
): Promise<(RevenueForPerformance & { readonly id: string })[]> {
  const rows = await prisma.revenue.findMany({
    where: { voidedAt: null, date: dayRange(from, to) },
    select: {
      id: true,
      motorcycleId: true,
      date: true,
      amount: true,
      type: true,
      reason: true,
      target: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    motorcycleId: row.motorcycleId,
    day: dateToBusinessDay(row.date),
    amount: row.amount,
    type: row.type,
    reason: row.reason,
    target: row.target,
  }));
}

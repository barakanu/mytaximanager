import { type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type StandDownReason,
  addDays,
  businessDayToDate,
  dateToBusinessDay,
} from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { fleetSettings } from "../shared/fleet-settings";

/**
 * A motorcycle's immobilisations as the screens read them: each with the task
 * that follows it up and what the costs naming it add up to, those running on
 * a day, and those a repair cost may still name. The writers are
 * `./stand-downs`.
 */

export interface StandDownRecord {
  readonly id: string;
  readonly motorcycleId: string;
  readonly startsOn: BusinessDay;
  /** `null` while the motorcycle is still off the road. */
  readonly endsOn: BusinessDay | null;
  readonly reason: StandDownReason;
  readonly notes: string | null;
  readonly createdBy: { readonly id: string; readonly name: string } | null;
  readonly createdAt: Date;
  /** Set when it was declared by mistake: it never happened. */
  readonly voidedAt: Date | null;
  readonly voidReason: string | null;
  /** The task that follows it up, when one was opened with it. */
  readonly task: { readonly id: string; readonly title: string; readonly done: boolean } | null;
  /** What the live expenses naming it add up to: what the immobilisation cost. */
  readonly spent: number;
}

const STAND_DOWN_SELECT = {
  id: true,
  motorcycleId: true,
  startsOn: true,
  endsOn: true,
  reason: true,
  notes: true,
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  task: { select: { id: true, title: true, status: true } },
} as const;

type StandDownRow = Prisma.MotorcycleStandDownGetPayload<{ select: typeof STAND_DOWN_SELECT }>;

function toStandDownView(row: StandDownRow, spent = 0): StandDownRecord {
  return {
    ...row,
    startsOn: dateToBusinessDay(row.startsOn),
    endsOn: row.endsOn ? dateToBusinessDay(row.endsOn) : null,
    // Text under a CHECK allowing exactly the domain's reasons.
    reason: row.reason as StandDownReason,
    task: row.task
      ? { id: row.task.id, title: row.task.title, done: row.task.status === "DONE" }
      : null,
    spent,
  };
}

/**
 * What the live expenses naming each of these stand-downs add up to, keyed by
 * stand-down: a voided expense paid for nothing, and a corrected one is
 * counted once, as its live successor.
 */
async function spentOn(ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const sums = await prisma.expense.groupBy({
    by: ["standDownId"],
    where: { standDownId: { in: [...ids] }, voidedAt: null },
    _sum: { amount: true },
  });
  return new Map(sums.map((sum) => [sum.standDownId ?? "", sum._sum.amount ?? 0]));
}

/** What one immobilisation cost so far: its expense page shows it beside the link. */
export async function standDownCost(id: string): Promise<number> {
  return (await spentOn([id])).get(id) ?? 0;
}

/** A motorcycle's stand-downs, voided ones included, the latest first, with what each cost. */
export async function standDownsOf(motorcycleId: string): Promise<StandDownRecord[]> {
  const rows = await prisma.motorcycleStandDown.findMany({
    where: { motorcycleId },
    select: STAND_DOWN_SELECT,
    orderBy: [{ startsOn: "desc" }, { id: "desc" }],
  });
  const spent = await spentOn(rows.map((row) => row.id));
  return rows.map((row) => toStandDownView(row, spent.get(row.id)));
}

/** An immobilisation a repair cost may name, as the expense form offers it. */
export interface PayableStandDown {
  readonly id: string;
  readonly motorcycleId: string;
  readonly reason: StandDownReason;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

/**
 * The immobilisations a repair, its parts or a service paid on `today` may
 * name: every live one still running, and those ended within the days a
 * manager sets (`repairBillDays`, thirty unless they say otherwise) — the
 * garage's bill often comes after the motorcycle is back. The latest first,
 * so the form's first choice for a motorcycle is its current or last one.
 */
export async function payableStandDowns(today: BusinessDay): Promise<PayableStandDown[]> {
  const { repairBillDays } = await fleetSettings();
  const since = businessDayToDate(addDays(today, -repairBillDays));
  const rows = await prisma.motorcycleStandDown.findMany({
    where: { voidedAt: null, OR: [{ endsOn: null }, { endsOn: { gte: since } }] },
    select: { id: true, motorcycleId: true, reason: true, startsOn: true, endsOn: true },
    orderBy: [{ startsOn: "desc" }, { id: "desc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    motorcycleId: row.motorcycleId,
    // Text under a CHECK allowing exactly the domain's reasons.
    reason: row.reason as StandDownReason,
    startsOn: dateToBusinessDay(row.startsOn),
    endsOn: row.endsOn ? dateToBusinessDay(row.endsOn) : null,
  }));
}

/** The live stand-down each motorcycle is in on `day`: what the fleet's badges say. */
export async function standDownsOn(day: BusinessDay): Promise<Map<string, StandDownRecord>> {
  const date = businessDayToDate(day);
  const rows = await prisma.motorcycleStandDown.findMany({
    where: {
      voidedAt: null,
      startsOn: { lte: date },
      OR: [{ endsOn: null }, { endsOn: { gte: date } }],
    },
    select: STAND_DOWN_SELECT,
  });
  return new Map(rows.map((row) => [row.motorcycleId, toStandDownView(row)]));
}

/**
 * Whether a cost may name this immobilisation: one of its own motorcycle
 * (the database's key says so too), and one that happened — a voided one is
 * on nobody's calendar, and a cost paid for it would explain nothing.
 */
export async function assertCostMayName(
  tx: Prisma.TransactionClient,
  standDownId: string,
  motorcycleId: string | null | undefined,
): Promise<void> {
  const standDown = await tx.motorcycleStandDown.findUnique({
    where: { id: standDownId },
    select: { motorcycleId: true, voidedAt: true },
  });
  if (!standDown || standDown.motorcycleId !== motorcycleId) {
    throw invalidInput(
      "expense.standDownOfAnother",
      "An expense names an immobilisation of its own motorcycle",
      { field: "standDownId" },
    );
  }
  if (standDown.voidedAt) throw conflict("standDown.voided", "This stand-down was voided");
}

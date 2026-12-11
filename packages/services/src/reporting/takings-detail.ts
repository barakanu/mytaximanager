import { prisma } from "@mtm/database";
import { type BusinessDay, type RevenueForPerformance, dateToBusinessDay } from "@mtm/domain";
import { dayRange } from "../shared/day-window";

/** One live takings entry, as a day-by-day detail shows it and links to it. */
export interface TakingsDay extends RevenueForPerformance {
  readonly id: string;
  /** What that day set aside for maintenance; zero when it all stayed in cash. */
  readonly maintenanceShare: number;
}

/**
 * The live takings of a period, one row per motorcycle and day, for the two
 * screens that show them a day at a time: the week's grid, and the detail of
 * the one motorcycle the performance page opens.
 *
 * Kept apart from the figures on purpose. The dashboard and the month
 * statement read the performance figures and never a single row, and carrying
 * every takings entry of a year through them to drop it was most of what a
 * year's dashboard moved.
 */
export async function takingsDetail(
  from: BusinessDay,
  to: BusinessDay,
  motorcycleId?: string,
): Promise<TakingsDay[]> {
  const rows = await prisma.revenue.findMany({
    where: {
      voidedAt: null,
      date: dayRange(from, to),
      ...(motorcycleId ? { motorcycleId } : {}),
    },
    select: {
      id: true,
      motorcycleId: true,
      date: true,
      amount: true,
      type: true,
      reason: true,
      target: true,
      maintenanceShare: true,
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    motorcycleId: row.motorcycleId,
    day: dateToBusinessDay(row.date),
    amount: row.amount,
    type: row.type,
    reason: row.reason,
    target: row.target,
    maintenanceShare: row.maintenanceShare,
  }));
}

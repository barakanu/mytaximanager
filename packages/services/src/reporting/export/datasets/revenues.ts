import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { sortKey, strictlyAfter } from "../../../shared/keyset";
import { csvDataset, dateRange, dayOf } from "../writer";

const REVENUE_SELECT = {
  id: true,
  date: true,
  amount: true,
  type: true,
  reason: true,
  target: true,
  cashShare: true,
  maintenanceShare: true,
  note: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  motorcycle: { select: { number: true } },
  driver: { select: { name: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.RevenueSelect;

type RevenueRow = Prisma.RevenueGetPayload<{ select: typeof REVENUE_SELECT }>;

/** Takings are read a day at a time, in fleet-number order within the day. */
export const revenues = csvDataset<RevenueRow>({
  columns: [
    "date",
    "motorcycle",
    "driver",
    "amount_minor_units",
    "amount",
    "currency",
    "type",
    "target_minor_units",
    "shortfall_reason",
    "cash_share_minor_units",
    "maintenance_share_minor_units",
    "note",
    "voided_on",
    "void_reason",
    "recorded_by",
    "recorded_at",
    "revenue_id",
  ],
  page: (range, last, take) =>
    prisma.revenue.findMany({
      where: {
        date: dateRange(range),
        ...(last
          ? strictlyAfter([
              sortKey("date", last.date),
              {
                level: { motorcycle: { number: last.motorcycle.number } },
                past: { motorcycle: { number: { gt: last.motorcycle.number } } },
                atLeast: { motorcycle: { number: { gte: last.motorcycle.number } } },
              },
              sortKey("id", last.id),
            ])
          : {}),
      },
      select: REVENUE_SELECT,
      orderBy: [{ date: "asc" }, { motorcycle: { number: "asc" } }, { id: "asc" }],
      take,
    }),
  row: (revenue, { terms }) => [
    dateToBusinessDay(revenue.date),
    revenue.motorcycle.number,
    revenue.driver?.name ?? "",
    revenue.amount,
    toMajorString(revenue.amount, terms.currency),
    terms.currency.code,
    revenue.type,
    revenue.target,
    revenue.reason ?? "",
    revenue.cashShare,
    revenue.maintenanceShare,
    revenue.note,
    dayOf(revenue.voidedAt, terms),
    revenue.voidReason,
    revenue.createdBy?.name ?? "",
    revenue.createdAt.toISOString(),
    revenue.id,
  ],
});

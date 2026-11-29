import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { afterRecorded, csvDataset, dateRange, dayOf } from "../writer";

/** The motorcycles sold in the period, and for how much. */
const SALE_SELECT = {
  id: true,
  date: true,
  amount: true,
  account: true,
  note: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  motorcycle: { select: { number: true } },
} satisfies Prisma.MotorcycleSaleSelect;

type SaleRow = Prisma.MotorcycleSaleGetPayload<{ select: typeof SALE_SELECT }>;

export const sales = csvDataset<SaleRow>({
  columns: [
    "date",
    "motorcycle",
    "amount_minor_units",
    "amount",
    "currency",
    "account",
    "note",
    "voided_on",
    "void_reason",
    "recorded_at",
    "sale_id",
  ],
  page: (range, last, take) =>
    prisma.motorcycleSale.findMany({
      where: { date: dateRange(range), ...(last ? afterRecorded("date", last) : {}) },
      select: SALE_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (sale, { terms }) => [
    dateToBusinessDay(sale.date),
    sale.motorcycle.number,
    sale.amount,
    toMajorString(sale.amount, terms.currency),
    terms.currency.code,
    sale.account,
    sale.note,
    dayOf(sale.voidedAt, terms),
    sale.voidReason,
    sale.createdAt.toISOString(),
    sale.id,
  ],
});

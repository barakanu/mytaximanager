import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { afterRecorded, csvDataset, dateRange, dayOf } from "../writer";

/** What the partners were paid out in the period. */
const PAYOUT_SELECT = {
  id: true,
  date: true,
  amount: true,
  account: true,
  reference: true,
  note: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  partner: { select: { name: true } },
} satisfies Prisma.PayoutSelect;

type PayoutRow = Prisma.PayoutGetPayload<{ select: typeof PAYOUT_SELECT }>;

export const payouts = csvDataset<PayoutRow>({
  columns: [
    "date",
    "partner",
    "amount_minor_units",
    "amount",
    "currency",
    "account",
    "reference",
    "note",
    "voided_on",
    "void_reason",
    "recorded_at",
    "payout_id",
  ],
  page: (range, last, take) =>
    prisma.payout.findMany({
      where: { date: dateRange(range), ...(last ? afterRecorded("date", last) : {}) },
      select: PAYOUT_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (payout, { terms }) => [
    dateToBusinessDay(payout.date),
    payout.partner.name,
    payout.amount,
    toMajorString(payout.amount, terms.currency),
    terms.currency.code,
    payout.account,
    payout.reference,
    payout.note,
    dayOf(payout.voidedAt, terms),
    payout.voidReason,
    payout.createdAt.toISOString(),
    payout.id,
  ],
});

import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { afterRecorded, csvDataset, dateRange, dayOf } from "../writer";

/** The repayments of the period, each with the debt it went to. */
const REPAYMENT_SELECT = {
  id: true,
  date: true,
  amount: true,
  account: true,
  note: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  debt: {
    select: {
      id: true,
      type: true,
      counterparty: true,
      driver: { select: { name: true } },
    },
  },
} satisfies Prisma.RepaymentSelect;

type RepaymentRow = Prisma.RepaymentGetPayload<{ select: typeof REPAYMENT_SELECT }>;

export const repayments = csvDataset<RepaymentRow>({
  columns: [
    "date",
    "debt_id",
    "debt_type",
    "counterparty",
    "driver",
    "amount_minor_units",
    "amount",
    "currency",
    "account",
    "note",
    "voided_on",
    "void_reason",
    "recorded_at",
    "repayment_id",
  ],
  page: (range, last, take) =>
    prisma.repayment.findMany({
      where: { date: dateRange(range), ...(last ? afterRecorded("date", last) : {}) },
      select: REPAYMENT_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (repayment, { terms }) => [
    dateToBusinessDay(repayment.date),
    repayment.debt.id,
    repayment.debt.type,
    repayment.debt.counterparty,
    repayment.debt.driver?.name ?? "",
    repayment.amount,
    toMajorString(repayment.amount, terms.currency),
    terms.currency.code,
    repayment.account,
    repayment.note,
    dayOf(repayment.voidedAt, terms),
    repayment.voidReason,
    repayment.createdAt.toISOString(),
    repayment.id,
  ],
});

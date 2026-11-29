import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, debtPartyName, toMajorString } from "@mtm/domain";
import { afterRecorded, csvDataset, dateRange } from "../writer";

/** Every line of the ledger in the period, by day, then when it was written. */
const JOURNAL_SELECT = {
  id: true,
  date: true,
  occurredOn: true,
  account: true,
  kind: true,
  amount: true,
  note: true,
  groupId: true,
  reversesId: true,
  createdAt: true,
  createdBy: { select: { name: true } },
  revenue: { select: { motorcycle: { select: { number: true } } } },
  expense: { select: { description: true, category: true } },
  contribution: { select: { partner: { select: { name: true } } } },
  debt: { select: { counterparty: true, driver: { select: { name: true } } } },
  repayment: {
    select: { debt: { select: { counterparty: true, driver: { select: { name: true } } } } },
  },
  sale: { select: { motorcycle: { select: { number: true } } } },
  payout: { select: { partner: { select: { name: true } } } },
  cashCount: { select: { date: true } },
} satisfies Prisma.LedgerEntrySelect;

type JournalRow = Prisma.LedgerEntryGetPayload<{ select: typeof JOURNAL_SELECT }>;

export const journal = csvDataset<JournalRow>({
  columns: [
    "date",
    "occurred_on",
    "account",
    "kind",
    "amount_minor_units",
    "amount",
    "currency",
    "source",
    "note",
    "is_reversal",
    "group_id",
    "entry_id",
    "recorded_by",
    "recorded_at",
  ],
  page: (range, last, take) =>
    prisma.ledgerEntry.findMany({
      where: { date: dateRange(range), ...(last ? afterRecorded("date", last) : {}) },
      select: JOURNAL_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (entry, { terms }) => [
    dateToBusinessDay(entry.date),
    entry.occurredOn ? dateToBusinessDay(entry.occurredOn) : "",
    entry.account,
    entry.kind,
    entry.amount,
    toMajorString(entry.amount, terms.currency),
    terms.currency.code,
    sourceOf(entry),
    entry.note,
    entry.reversesId ? "reversal" : "",
    entry.groupId,
    entry.id,
    entry.createdBy?.name ?? "",
    entry.createdAt.toISOString(),
  ],
});

function sourceOf(entry: JournalRow): string {
  if (entry.revenue) return `motorcycle ${entry.revenue.motorcycle.number}`;
  if (entry.expense) return entry.expense.description;
  if (entry.contribution) return entry.contribution.partner.name;
  if (entry.debt) return debtPartyName(entry.debt) ?? "";
  if (entry.repayment) return debtPartyName(entry.repayment.debt) ?? "";
  if (entry.sale) return `motorcycle ${entry.sale.motorcycle.number}`;
  if (entry.payout) return entry.payout.partner.name;
  // A count's gap, and its reversal: an adjustment like a manual one, but for
  // the count it names — by the day that was counted, the account being the
  // line's own.
  if (entry.cashCount) return `count of ${dateToBusinessDay(entry.cashCount.date)}`;
  return "";
}

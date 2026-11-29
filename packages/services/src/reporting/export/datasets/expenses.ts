import { prisma, type Prisma } from "@mtm/database";
import { dateToBusinessDay, toMajorString } from "@mtm/domain";
import { type ExpenseScope, scopeWhere } from "../../../documents/expenses";
import { afterRecorded, csvDataset, dateRange, dayOf } from "../writer";

/** The expenses of the period, narrowed as the expenses screen narrowed them. */
const EXPENSE_SELECT = {
  id: true,
  date: true,
  category: true,
  amount: true,
  account: true,
  description: true,
  supplier: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  motorcycle: { select: { number: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.ExpenseSelect;

type ExpenseRow = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE_SELECT }>;

export const expenses = csvDataset<ExpenseRow, { readonly expenses?: ExpenseScope }>({
  columns: [
    "date",
    "category",
    "description",
    "amount_minor_units",
    "amount",
    "currency",
    "account",
    "motorcycle",
    "supplier",
    "voided_on",
    "void_reason",
    "recorded_by",
    "recorded_at",
    "expense_id",
  ],
  page: (range, last, take, { expenses: scope = {} }) =>
    prisma.expense.findMany({
      where: {
        date: dateRange(range),
        // The list's own filter, the search included: a download taken from a
        // narrowed screen holds what the screen showed, and nothing else.
        ...scopeWhere(scope),
        ...(last ? afterRecorded("date", last) : {}),
      },
      select: EXPENSE_SELECT,
      orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (expense, { terms }) => [
    dateToBusinessDay(expense.date),
    expense.category,
    expense.description,
    expense.amount,
    toMajorString(expense.amount, terms.currency),
    terms.currency.code,
    expense.account ?? "",
    expense.motorcycle?.number ?? "",
    expense.supplier,
    dayOf(expense.voidedAt, terms),
    expense.voidReason,
    expense.createdBy?.name ?? "",
    expense.createdAt.toISOString(),
    expense.id,
  ],
});

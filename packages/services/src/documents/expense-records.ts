import { type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, type ExpenseCategory } from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { dayRange, dayWindowWhere } from "../shared/day-window";
import { type Page, cursorPage } from "../shared/page";

/** How an expense is read: paid from an account, or owed as a supplier debt. */

export const EXPENSE_SELECTION = {
  id: true,
  date: true,
  category: true,
  amount: true,
  account: true,
  description: true,
  supplier: true,
  standDown: { select: { id: true, reason: true, startsOn: true, endsOn: true } },
  debt: { select: { id: true, dueOn: true } },
  settledWithRevenue: {
    select: { id: true, date: true, voidedAt: true, motorcycle: { select: { number: true } } },
  },
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  motorcycle: { select: { id: true, number: true } },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, sizeBytes: true },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.ExpenseSelect;

export type ExpenseRecord = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE_SELECTION }>;

/**
 * Which expenses a list, a breakdown or an export is about, beyond the period.
 *
 * `motorcycleId: null` asks for general costs, the ones attached to no
 * motorcycle; leaving it out asks for every expense.
 */
export interface ExpenseScope {
  readonly category?: ExpenseCategory;
  readonly motorcycleId?: string | null;
  /** Description or supplier, matched on the server so a paged list cannot miss older rows. */
  readonly q?: string;
}

function searchWhere(q?: string): Prisma.ExpenseWhereInput {
  const term = q?.trim();
  if (!term) return {};
  return {
    OR: [
      { description: { contains: term, mode: "insensitive" } },
      { supplier: { contains: term, mode: "insensitive" } },
    ],
  };
}

export function scopeWhere(scope: ExpenseScope): Prisma.ExpenseWhereInput {
  return {
    ...(scope.category ? { category: scope.category } : {}),
    ...(scope.motorcycleId !== undefined ? { motorcycleId: scope.motorcycleId } : {}),
    ...searchWhere(scope.q),
  };
}

export interface ExpenseFilter extends ExpenseScope, Page {
  readonly from?: BusinessDay;
  readonly to?: BusinessDay;
  readonly includeVoided?: boolean;
}

export async function listExpenses(filter: ExpenseFilter): Promise<ExpenseRecord[]> {
  return prisma.expense.findMany({
    where: {
      ...(filter.includeVoided ? {} : { voidedAt: null }),
      ...scopeWhere(filter),
      ...dayWindowWhere(filter.from, filter.to),
    },
    select: EXPENSE_SELECTION,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    ...cursorPage(filter),
  });
}

export async function getExpense(id: string): Promise<ExpenseRecord> {
  const row = await prisma.expense.findUnique({ where: { id }, select: EXPENSE_SELECTION });
  if (!row) throw notFound("expense.one");
  return row;
}

/**
 * What the live expenses of a period come to within a scope, and how many
 * there are: the figure above a list that is paged and shows cancelled rows
 * struck through, so adding up what is on screen would give neither.
 */
export async function expenseTotal(
  from: BusinessDay,
  to: BusinessDay,
  scope: ExpenseScope = {},
): Promise<{ readonly total: number; readonly count: number }> {
  const result = await prisma.expense.aggregate({
    where: { voidedAt: null, date: dayRange(from, to), ...scopeWhere(scope) },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return { total: result._sum.amount ?? 0, count: result._count._all };
}

/** Totals per category over a period, largest first. */
export interface ExpenseCategoryTotal {
  readonly category: ExpenseCategory;
  readonly total: number;
  readonly count: number;
}

export async function expenseTotalsByCategory(
  from: BusinessDay,
  to: BusinessDay,
  scope: ExpenseScope = {},
): Promise<ExpenseCategoryTotal[]> {
  const rows = await prisma.expense.groupBy({
    by: ["category"],
    where: {
      voidedAt: null,
      date: dayRange(from, to),
      ...scopeWhere(scope),
    },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return rows
    .map((row) => ({
      category: row.category,
      total: row._sum.amount ?? 0,
      count: row._count._all,
    }))
    .sort((a, b) => b.total - a.total);
}

export interface MotorcycleExpenseTotal {
  readonly motorcycleId: string | null;
  readonly number: number | null;
  readonly total: number;
  readonly count: number;
}

/**
 * Totals per motorcycle over a period, largest first.
 *
 * The row with no motorcycle is kept rather than dropped: general costs are
 * real money, and a breakdown whose parts do not add up to the total is a
 * breakdown nobody trusts.
 */
export async function expenseTotalsByMotorcycle(
  from: BusinessDay,
  to: BusinessDay,
  scope: ExpenseScope = {},
): Promise<MotorcycleExpenseTotal[]> {
  const rows = await prisma.expense.groupBy({
    by: ["motorcycleId"],
    where: {
      voidedAt: null,
      date: dayRange(from, to),
      ...scopeWhere(scope),
    },
    _sum: { amount: true },
    _count: { _all: true },
  });

  const identified = rows.map((row) => row.motorcycleId).filter((id): id is string => id !== null);
  const motorcycles = await prisma.motorcycle.findMany({
    where: { id: { in: identified } },
    select: { id: true, number: true },
  });
  const numberById = new Map(motorcycles.map((motorcycle) => [motorcycle.id, motorcycle.number]));

  return rows
    .map((row) => ({
      motorcycleId: row.motorcycleId,
      number: row.motorcycleId ? (numberById.get(row.motorcycleId) ?? null) : null,
      total: row._sum.amount ?? 0,
      count: row._count._all,
    }))
    .sort((a, b) => b.total - a.total);
}

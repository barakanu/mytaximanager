import { type Prisma, prisma } from "@mtm/database";
import type { Account, BusinessDay } from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { dayWindowWhere } from "../shared/day-window";
import { type Page, cursorPage } from "../shared/page";

/**
 * Reading the journal: every line newest first, one movement's lines, one
 * record's lines.
 *
 * Every entry keeps a link to whatever caused it, so the reader can be shown a
 * translated label composed at display time rather than wording frozen in the
 * database.
 */

const JOURNAL_SELECTION = {
  id: true,
  account: true,
  amount: true,
  date: true,
  occurredOn: true,
  kind: true,
  note: true,
  groupId: true,
  reversesId: true,
  createdAt: true,
  reversedBy: { select: { id: true } },
  reverses: { select: { kind: true, note: true } },
  // The record's own day and motorcycle, so a line can link to where it is
  // read — and whether the record corrects an earlier one, so the line can
  // say so without the reader opening it.
  revenue: {
    select: {
      id: true,
      date: true,
      correctsId: true,
      motorcycle: { select: { id: true, number: true } },
    },
  },
  expense: {
    select: { id: true, date: true, correctsId: true, description: true, category: true },
  },
  contribution: { select: { id: true, correctsId: true, partner: { select: { name: true } } } },
  repayment: {
    select: {
      id: true,
      correctsId: true,
      debt: { select: { counterparty: true, type: true, driver: { select: { name: true } } } },
    },
  },
  debt: {
    select: {
      id: true,
      correctsId: true,
      counterparty: true,
      type: true,
      driver: { select: { name: true } },
    },
  },
  sale: { select: { id: true, correctsId: true, motorcycle: { select: { number: true } } } },
  payout: { select: { id: true, correctsId: true, partner: { select: { name: true } } } },
  cashCount: { select: { id: true, correctsId: true, note: true } },
} satisfies Prisma.LedgerEntrySelect;

export type JournalEntry = Prisma.LedgerEntryGetPayload<{ select: typeof JOURNAL_SELECTION }>;

export interface JournalFilter extends Page {
  readonly from?: BusinessDay;
  readonly to?: BusinessDay;
  readonly account?: Account;
  /** Description, supplier, reference, note or counterparty, matched on the server. */
  readonly q?: string;
}

function journalSearchWhere(q?: string): Prisma.LedgerEntryWhereInput {
  const term = q?.trim();
  if (!term) return {};
  const contains = { contains: term, mode: "insensitive" as const };
  return {
    OR: [
      { note: contains },
      { revenue: { note: contains } },
      { expense: { OR: [{ description: contains }, { supplier: contains }] } },
      { contribution: { OR: [{ purpose: contains }, { reference: contains }] } },
      { payout: { OR: [{ note: contains }, { reference: contains }] } },
      { debt: { counterparty: contains } },
      { repayment: { note: contains } },
      { sale: { note: contains } },
      { cashCount: { note: contains } },
    ],
  };
}

/**
 * Journal page, newest first.
 *
 * Every entry keeps a link to whatever caused it, so the reader can be shown a
 * translated label composed at display time rather than wording frozen in the
 * database.
 */
export async function journal(filter: JournalFilter): Promise<JournalEntry[]> {
  return prisma.ledgerEntry.findMany({
    where: {
      ...(filter.account ? { account: filter.account } : {}),
      ...journalSearchWhere(filter.q),
      ...dayWindowWhere(filter.from, filter.to),
    },
    select: JOURNAL_SELECTION,
    // The id breaks the tie: identifiers are time-ordered (uuid v7), and cursor
    // paging needs an ordering no two rows can share or a page boundary starts
    // repeating or skipping entries.
    orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    ...cursorPage(filter),
  });
}

/**
 * A journal line with who wrote it.
 *
 * A transfer or an adjustment has no parent row, so its lines are all there is
 * to say who recorded it — and who voided it: the void's author and reason are
 * its reversing lines' (`voidLedgerGroup`). The journal itself does without the
 * join, a hundred lines at a time.
 */
const GROUP_SELECTION = {
  ...JOURNAL_SELECTION,
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.LedgerEntrySelect;

export type LedgerGroupEntry = Prisma.LedgerEntryGetPayload<{ select: typeof GROUP_SELECTION }>;

/**
 * Every line of one movement, oldest first: its legs, then — once it has been
 * voided — the lines reversing them, which keep the group's id.
 */
export async function getLedgerGroup(groupId: string): Promise<LedgerGroupEntry[]> {
  const rows = await prisma.ledgerEntry.findMany({
    where: { groupId },
    select: GROUP_SELECTION,
    orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  if (rows.length === 0) throw notFound("cashbook.movement");
  return rows;
}

/** The record whose lines are wanted, named by the one link its lines carry. */
export type LedgerLineSource =
  | { readonly revenueId: string }
  | { readonly expenseId: string }
  | { readonly cashCountId: string };

/**
 * Every line one record put in the journal, oldest first: its own legs, then —
 * once it has been voided — the lines reversing them, which keep the record's
 * link. A record's own page lists them so a reader can see which account each
 * share of a day's takings went to, and on which day a correction gave the
 * money back. A read, never a write: the lines are the record's, and the
 * record decides whether it exists (`loadRecord`), so nothing is thrown here.
 */
export async function ledgerLinesOf(source: LedgerLineSource): Promise<LedgerGroupEntry[]> {
  return prisma.ledgerEntry.findMany({
    where: source,
    select: GROUP_SELECTION,
    orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

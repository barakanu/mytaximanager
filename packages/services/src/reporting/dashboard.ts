import { Prisma, prisma } from "@mtm/database";
import { type AccountBalances, type BusinessDay, operatingResult } from "@mtm/domain";
import { collectedArrears, writtenOffAdvances } from "../documents/debt-balances";
import { fleetCounts } from "../fleet/motorcycles";
import { accountBalances } from "../ledger/balances";
import { type PerformanceReport, performanceReport } from "./performance";
import { operatingCategoryOnly } from "./sql-twins";

/** What the fleet earned over a period. */
export interface PeriodFigures {
  /** Live takings dated in the period. */
  readonly revenue: number;
  /** Live expenses dated in the period, motorcycle purchases left out. */
  readonly expenses: number;
  /** Advances written off in the period: a loss, though no cash moved. */
  readonly writtenOff: number;
  /** Shortfalls brought back in the period: takings that arrived late. */
  readonly collectedArrears: number;
  /**
   * The operating result: takings less expenses, less the advances written
   * off, plus the shortfalls brought back. The one definition every screen
   * that says "résultat" reads — the capital screen's is the same sum since
   * the first day.
   */
  readonly result: number;
}

/**
 * Takings, expenses and their difference over an inclusive range, summed by
 * the database.
 *
 * An activity figure, read as corrected: a takings entry
 * voided since is not the period's. Buying a motorcycle is capital spent, in
 * the fleet's value already, and is left out — as the capital screen's
 * operating result leaves it out — or the month a partner's money became a
 * motorcycle would read as a loss. An advance written off in the period is
 * subtracted: no cash moved that day, but the money is lost, and a loss no
 * result shows is a loss nobody reads.
 */
export async function periodFigures(from: BusinessDay, to: BusinessDay): Promise<PeriodFigures> {
  const [[row], writtenOff, arrears] = await Promise.all([
    prisma.$queryRaw<{ revenue: bigint; expenses: bigint }[]>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM(amount), 0)::bigint FROM revenues
        WHERE "voidedAt" IS NULL AND date >= ${from}::date AND date <= ${to}::date) AS revenue,
      (SELECT COALESCE(SUM(amount), 0)::bigint FROM expenses
        WHERE "voidedAt" IS NULL AND ${operatingCategoryOnly}
          AND date >= ${from}::date AND date <= ${to}::date) AS expenses
    `),
    writtenOffAdvances(from, to),
    collectedArrears(from, to),
  ]);
  const revenue = Number(row?.revenue ?? 0n);
  const expenses = Number(row?.expenses ?? 0n);
  return {
    revenue,
    expenses,
    writtenOff,
    collectedArrears: arrears,
    result: operatingResult(revenue, expenses, writtenOff, arrears),
  };
}

/**
 * When the most recent takings or expense reached the books, or null for none.
 *
 * Partners read the figures from far away; "the week was flat" and "nothing has
 * been typed in since Tuesday" look the same on a chart. The moment the last
 * entry was written — not the day it is about — is what tells them apart.
 * Voided entries count: someone was entering.
 */
export async function lastEntryReceivedAt(): Promise<Date | null> {
  const [row] = await prisma.$queryRaw<{ at: Date | null }[]>(Prisma.sql`
    SELECT GREATEST(
      (SELECT MAX("createdAt") FROM revenues),
      (SELECT MAX("createdAt") FROM expenses)
    ) AS at
  `);
  return row?.at ?? null;
}

/**
 * Headline figures for the dashboard, for the period on screen.
 *
 * Takings, expenses and result follow the period the reader chose, beside the
 * same figures for `previous` — the equivalent period just before — so a
 * figure is never read without something to read it against. The cash is the
 * cash now, whatever the period. The fleet is counted by its dates, as every
 * report counts it.
 */
export interface DashboardSummary {
  /** The cash now, in both accounts — not as it stood at the end of the period. */
  readonly balances: AccountBalances;
  readonly performance: PerformanceReport;
  readonly figures: PeriodFigures;
  /** The same figures for the period just before, or null when none was asked for. */
  readonly previous: PeriodFigures | null;
  /** When the last entry reached the books — not the day it is about. */
  readonly lastEntryAt: Date | null;
  /** Motorcycles owned on the day, counted by the dates. */
  readonly fleetSize: number;
  /** Of those, the ones on the road: in service, and in no stand-down. */
  readonly activeCount: number;
  /** Of those in service, the ones declared off the road ("au garage"). */
  readonly standingDownCount: number;
}

export async function dashboardSummary(
  today: BusinessDay,
  from: BusinessDay,
  to: BusinessDay,
  previous: { readonly from: BusinessDay; readonly to: BusinessDay } | null = null,
): Promise<DashboardSummary> {
  const [balances, performance, counts, figures, before, lastEntryAt] = await Promise.all([
    accountBalances(),
    performanceReport(from, to),
    fleetCounts(today),
    periodFigures(from, to),
    previous ? periodFigures(previous.from, previous.to) : Promise.resolve(null),
    lastEntryReceivedAt(),
  ]);

  return {
    balances,
    performance,
    figures,
    previous: before,
    lastEntryAt,
    fleetSize: counts.total,
    activeCount: counts.inService,
    standingDownCount: counts.standingDown,
  };
}

/**
 * Where a period's operating result comes from: the motorcycles' direct
 * margin, less what no motorcycle carries.
 *
 * The profitability screen gives each motorcycle its takings less the costs
 * attached to it once it entered service — its direct margin — and the
 * dashboard gives the fleet its operating result. They are two figures under
 * two names, and this is the bridge between them: the direct margins, less
 * the costs attached to no motorcycle (the fleet's own), less the costs of a
 * motorcycle before it entered service (its launch, which the profitability
 * screen counts against its purchase instead), less the advances written off,
 * plus the shortfalls brought back in the period. They always add up to
 * `periodFigures(from, to).result`
 * (`tests/reporting/result-bridge.test.ts`).
 */
export interface ResultBreakdown {
  /** Takings less the costs attached to a motorcycle in service. */
  readonly directMargin: number;
  /** Operating costs attached to no motorcycle. */
  readonly fleetCosts: number;
  /** Operating costs of a motorcycle dated before it entered service. */
  readonly launchCosts: number;
  /** Advances written off in the period. */
  readonly writtenOff: number;
  /** Shortfalls brought back in the period. Not part of the direct margin. */
  readonly collectedArrears: number;
  /** The operating result, the lines above added up. */
  readonly result: number;
}

export async function resultBreakdown(
  from: BusinessDay,
  to: BusinessDay,
): Promise<ResultBreakdown> {
  const [[row], writtenOff, arrears] = await Promise.all([
    prisma.$queryRaw<
      { revenue: bigint; attached: bigint; launch: bigint; fleet: bigint }[]
    >(Prisma.sql`
      SELECT
        (SELECT COALESCE(SUM(amount), 0)::bigint FROM revenues
          WHERE "voidedAt" IS NULL AND date >= ${from}::date AND date <= ${to}::date) AS revenue,
        COALESCE(SUM(e.amount) FILTER (
          WHERE m."enteredServiceOn" IS NOT NULL AND e.date >= m."enteredServiceOn"), 0)::bigint
          AS attached,
        COALESCE(SUM(e.amount) FILTER (
          WHERE e."motorcycleId" IS NOT NULL
            AND (m."enteredServiceOn" IS NULL OR e.date < m."enteredServiceOn")), 0)::bigint
          AS launch,
        COALESCE(SUM(e.amount) FILTER (WHERE e."motorcycleId" IS NULL), 0)::bigint AS fleet
      FROM expenses e
      LEFT JOIN motorcycles m ON m.id = e."motorcycleId"
      WHERE e."voidedAt" IS NULL AND ${operatingCategoryOnly}
        AND e.date >= ${from}::date AND e.date <= ${to}::date
    `),
    writtenOffAdvances(from, to),
    collectedArrears(from, to),
  ]);
  const directMargin = Number(row?.revenue ?? 0n) - Number(row?.attached ?? 0n);
  const fleetCosts = Number(row?.fleet ?? 0n);
  const launchCosts = Number(row?.launch ?? 0n);
  return {
    directMargin,
    fleetCosts,
    launchCosts,
    writtenOff,
    collectedArrears: arrears,
    result: directMargin - fleetCosts - launchCosts - writtenOff + arrears,
  };
}

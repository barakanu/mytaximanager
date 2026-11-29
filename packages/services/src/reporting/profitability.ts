import { Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type MotorcycleProfitability,
  computeMotorcycleProfitability,
} from "@mtm/domain";
import { motorcyclesForFigures } from "../fleet/motorcycles";
import { activityStart, operatingTerms } from "../shared/terms";
import { asItStood, operatingCategoryOnly } from "./sql-twins";

/**
 * Per-motorcycle profitability, as the books stood at the end of `asOf`.
 *
 * "As of" has to mean what it says: see {@link asItStood}. Filtering on
 * `voidedAt IS NULL` alone would let a correction made in October move a
 * figure shared for June — the one thing the journal's dating exists to
 * prevent — and filtering on the void alone would count a corrected record
 * and its replacement together.
 *
 * Purchases booked as expenses (`ACQUISITION`) are left out: the motorcycle's
 * purchase price already is its acquisition, and counting both would double
 * its launch investment.
 */
export async function profitabilityReport(asOf: BusinessDay): Promise<MotorcycleProfitability[]> {
  const [rows, terms, booksStartOn] = await Promise.all([
    motorcyclesForFigures(),
    operatingTerms(),
    activityStart(),
  ]);
  const liveOn = asItStood(asOf, terms.timeZone);

  // One row per motorcycle-day since the start, so the day comes back as text
  // and the amount as an integer: turning tens of thousands of DATE values into
  // `Date` objects and back into strings was most of this report's time. A
  // day's takings for one motorcycle fit an integer many times over.
  const [revenues, expenses] = await Promise.all([
    prisma.$queryRaw<{ motorcycleId: string; day: BusinessDay; amount: number }[]>(Prisma.sql`
      SELECT "motorcycleId", to_char(date, 'YYYY-MM-DD') AS day, SUM(amount)::integer AS amount
      FROM revenues
      WHERE date <= ${asOf}::date AND ${liveOn}
      GROUP BY "motorcycleId", date
    `),
    prisma.$queryRaw<{ motorcycleId: string; day: BusinessDay; amount: number }[]>(Prisma.sql`
      SELECT "motorcycleId", to_char(date, 'YYYY-MM-DD') AS day, SUM(amount)::integer AS amount
      FROM expenses
      WHERE "motorcycleId" IS NOT NULL
        AND ${operatingCategoryOnly}
        AND date <= ${asOf}::date
        AND ${liveOn}
      GROUP BY "motorcycleId", date
    `),
  ]);

  // The sale as it stood. One sale is live at a time, and a replacement can
  // only be written after its predecessor was voided — so at most one row per
  // motorcycle stood at the end of any day; the sum is over that one.
  const sales = await prisma.$queryRaw<
    { motorcycleId: string; day: BusinessDay; amount: number }[]
  >(
    Prisma.sql`
      SELECT "motorcycleId", to_char(max(date), 'YYYY-MM-DD') AS day, SUM(amount)::integer AS amount
      FROM motorcycle_sales
      WHERE date <= ${asOf}::date AND ${liveOn}
      GROUP BY "motorcycleId"
    `,
  );
  const saleByMotorcycle = new Map(sales.map((row) => [row.motorcycleId, row]));

  const byMotorcycle = (source: typeof revenues) => {
    const map = new Map<string, { day: BusinessDay; amount: number }[]>();
    for (const row of source) {
      const bucket = map.get(row.motorcycleId);
      const item = { day: row.day, amount: row.amount };
      if (bucket) bucket.push(item);
      else map.set(row.motorcycleId, [item]);
    }
    return map;
  };
  const revenueByMotorcycle = byMotorcycle(revenues);
  const costByMotorcycle = byMotorcycle(expenses);

  // In fleet-number order, as `motorcyclesForFigures` reads them.
  return rows.map((row) =>
    computeMotorcycleProfitability(
      {
        id: row.id,
        number: row.number,
        make: row.make,
        purchasePrice: row.purchasePrice,
        recoveredBeforeBooks: row.recoveredBeforeBooks,
        enteredServiceOn: row.enteredServiceOn,
        leftServiceOn: row.leftServiceOn,
      },
      revenueByMotorcycle.get(row.id) ?? [],
      costByMotorcycle.get(row.id) ?? [],
      asOf,
      saleByMotorcycle.get(row.id) ?? null,
      booksStartOn,
    ),
  );
}

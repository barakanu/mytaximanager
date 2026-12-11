import { beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@mtm/database";
import { type BusinessDay, addDays, businessDayOf, stoodAtEndOf } from "@mtm/domain";
import { asItStood } from "../../src/reporting/sql-twins";
import { seedExportFixture } from "./export-fixture";
import { db, resetDatabase } from "../support/helpers";

/**
 * "As it stood at the end of a day" is written twice: once in the domain, for
 * the rows an export walks one by one, and once in SQL, for the reports that
 * sum rows where they are stored. This proves the two pick the same records.
 *
 * Over every voidable table of the export's fixture, which writes, voids and
 * re-enters records on either side of midnight; on every day an instant of
 * that fixture falls on and the day before it, which is where a boundary
 * would slip; in the fleet's zone and in the two farthest from it, where the
 * same instant is on another day.
 */

const TABLES = [
  "revenues",
  "expenses",
  "contributions",
  "debts",
  "repayments",
  "motorcycle_sales",
  "payouts",
] as const;

const ZONES = ["Etc/GMT-1", "Pacific/Kiritimati", "Pacific/Pago_Pago"] as const;

interface Row {
  readonly id: string;
  readonly createdAt: Date;
  readonly voidedAt: Date | null;
}

const rows = new Map<(typeof TABLES)[number], Row[]>();

beforeAll(async () => {
  await resetDatabase();
  await seedExportFixture();
  for (const table of TABLES) {
    rows.set(
      table,
      await db.$queryRaw<Row[]>(Prisma.sql`
        SELECT id::text AS id, "createdAt", "voidedAt" FROM ${Prisma.raw(`"${table}"`)}
      `),
    );
  }
});

/** Every day an instant of the table lands on, in the zone, and the day before each. */
function boundaries(table: readonly Row[], zone: string): BusinessDay[] {
  const days = new Set<BusinessDay>();
  for (const row of table) {
    for (const instant of [row.createdAt, row.voidedAt]) {
      if (!instant) continue;
      const day = businessDayOf(instant, zone);
      days.add(day);
      days.add(addDays(day, -1));
    }
  }
  return [...days].sort();
}

describe.each(ZONES)("as it stood, in %s", (zone) => {
  it.each(TABLES)("picks the same %s in SQL as in the domain", async (table) => {
    const written = rows.get(table)!;
    expect(written.some((row) => row.voidedAt !== null)).toBe(true);

    for (const day of boundaries(written, zone)) {
      const inSql = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT id::text AS id FROM ${Prisma.raw(`"${table}"`)} WHERE ${asItStood(day, zone)}
      `);
      const inDomain = written.filter((row) => stoodAtEndOf(row, day, zone));
      expect(inSql.map((row) => row.id).sort(), `${table} on ${day}`).toEqual(
        inDomain.map((row) => row.id).sort(),
      );
    }
  });
});

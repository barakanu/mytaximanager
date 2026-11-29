import {
  DEFAULT_FLEET_SETTINGS,
  type FleetSettings,
  type OperationSeed,
  toStoredOperatingTerms,
} from "@mtm/domain";
import type { PoolClient } from "pg";
import { LEGACY_FLEET_ID } from "../fleets";
import { withOwnerClient } from "./pool";
import { uuidv7 } from "./uuidv7";

/**
 * Seeds the fleet's operating terms into the `operations` row, and the
 * settings a manager tunes into `fleet_settings`, when a database has none.
 *
 * The migration creates `operations` empty: which time zone, currency and peg
 * a new deployment starts on is `OPERATION` in `@mtm/domain`, and no SQL
 * spells a fleet's terms. This writes them — run by the migrate image after
 * every deploy and by the seed — when the row is absent, and never over one
 * that exists: from then on the row is the source, and Settings edits it. The settings row is written
 * by its migration; it is created here too, from `DEFAULT_FLEET_SETTINGS`,
 * for a database that lost it, and likewise never rewritten.
 *
 * The working week is dated and the screens own it (`working_weeks`): this
 * writes the first one, from `OPERATION.workingDays` (those days DUE, the
 * others the driver's), into a database that has none, and never touches
 * one that has.
 *
 * The activity's first day is not the constant's to say: a new row starts on
 * the earliest fact the books already hold, or on the day it is written, in
 * the fleet's zone — Settings moves it earlier for books typed in after the
 * fact. A fixture that records past days sets its own
 * (`truncateOperationalTables`' `activityStartsOn`).
 *
 * Every row it creates is on the trail, like the application's: the terms',
 * the first week's, the settings'. A run that finds them all in place writes
 * nothing.
 *
 * Plain SQL on the owner's connection, like the other owner tools: the
 * one-shot migrate container has `pg` and no generated client.
 */
export interface OperatingTermsWritten {
  /** True when the operations row did not exist before; false when it was there. */
  readonly created: boolean;
}

export async function upsertOperatingTerms(
  connectionString: string,
  terms: OperationSeed,
  settings: FleetSettings = DEFAULT_FLEET_SETTINGS,
): Promise<OperatingTermsWritten> {
  const stored = toStoredOperatingTerms(terms);
  return withOwnerClient(connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      await ensureFleet(client);
      const inserted = await client.query(
        `INSERT INTO "operations" (
           "fleetId", "timeZone", "currencyCode", "minorUnitExponent",
           "defaultDailyTarget", "defaultMaintenanceShare",
           "foreignCurrencyCode", "foreignMinorUnitExponent", "pegScaled",
           "activityStartsOn"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
           COALESCE(earliest_recorded_fact($1::uuid), (now() AT TIME ZONE $2)::date))
         ON CONFLICT ("fleetId") DO NOTHING`,
        [
          LEGACY_FLEET_ID,
          stored.timeZone,
          stored.currencyCode,
          stored.minorUnitExponent,
          stored.defaultDailyTarget,
          stored.defaultMaintenanceShare,
          stored.foreignCurrencyCode,
          stored.foreignMinorUnitExponent,
          stored.pegScaled === null ? null : stored.pegScaled.toString(),
        ],
      );
      const created = inserted.rowCount === 1;
      if (created) {
        await client.query(
          `INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "lineageId", "after")
           VALUES ($1, 'CREATE', 'Operation', $2, $2, $3::jsonb)`,
          [uuidv7(), LEGACY_FLEET_ID, await snapshot(client)],
        );
      }
      await writeFirstWeek(client, terms);
      await ensureFleetSettings(client, settings);
      await client.query("COMMIT");
      return { created };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}

/**
 * The settings row, created from `settings` when there is none, with its
 * creation on the trail. An existing row is left as Settings set it.
 */
async function ensureFleetSettings(client: PoolClient, settings: FleetSettings): Promise<void> {
  const { rows } = await client.query<{ snapshot: string }>(
    `INSERT INTO "fleet_settings" (
       "fleetId", "missingRevenueRemindAt", "overdueDebtsRemindAt", "fleetAttentionRemindAt",
       "paperWarningDays", "expectedPaperKinds", "expectedDriverPaperKinds", "taskSoonDays",
       "debtSoonDays", "catchUpDays",
       "targetMetRate", "completenessGoodFrom", "completenessFairFrom", "completenessPoorFrom",
       "paybackHorizonWeeks", "confirmTakingsFromRate", "defaultLocale", "mailSenderName",
       "repairBillDays"
     ) VALUES (
       $1, $2, $3, $4, $5, $6::text[], $7::text[], $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19
     )
     ON CONFLICT ("fleetId") DO NOTHING
     RETURNING (to_jsonb("fleet_settings") - 'createdAt' - 'updatedAt')::text AS snapshot`,
    [
      LEGACY_FLEET_ID,
      settings.missingRevenueRemindAt,
      settings.overdueDebtsRemindAt,
      settings.fleetAttentionRemindAt,
      settings.paperWarningDays,
      [...settings.expectedPaperKinds],
      [...settings.expectedDriverPaperKinds],
      settings.taskSoonDays,
      settings.debtSoonDays,
      settings.catchUpDays,
      settings.targetMetRate,
      settings.completenessGoodFrom,
      settings.completenessFairFrom,
      settings.completenessPoorFrom,
      settings.paybackHorizonWeeks,
      settings.confirmTakingsFromRate,
      settings.defaultLocale,
      settings.mailSenderName,
      settings.repairBillDays,
    ],
  );
  const created = rows[0];
  if (!created) return;
  await client.query(
    `INSERT INTO "audit_events"
       ("id", "action", "entityType", "entityId", "lineageId", "after")
     VALUES ($1, 'CREATE', 'FleetSettings', $2, $2, $3::jsonb)`,
    [uuidv7(), LEGACY_FLEET_ID, created.snapshot],
  );
}

async function ensureFleet(client: PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO "fleets" ("id", "name", "status")
     VALUES ($1, 'Fleet', 'ACTIVE')
     ON CONFLICT ("id") DO UPDATE
       SET "status" = 'ACTIVE',
           "trialEndsAt" = NULL,
           "paidThroughOn" = NULL,
           "updatedAt" = CURRENT_TIMESTAMP`,
    [LEGACY_FLEET_ID],
  );
}

/**
 * The row as the trail keeps it — every column `snapshotFor("Operation", …)`
 * records, the peg as its digits — as JSON text.
 */
async function snapshot(client: PoolClient): Promise<string> {
  const { rows } = await client.query<{ snapshot: string }>(
    `SELECT jsonb_build_object(
              'fleetId', o."fleetId",
              'timeZone', o."timeZone",
              'currencyCode', o."currencyCode",
              'minorUnitExponent', o."minorUnitExponent",
              'defaultDailyTarget', o."defaultDailyTarget",
              'defaultMaintenanceShare', o."defaultMaintenanceShare",
              'foreignCurrencyCode', o."foreignCurrencyCode",
              'foreignMinorUnitExponent', o."foreignMinorUnitExponent",
              'pegScaled', o."pegScaled"::text,
              'activityStartsOn', o."activityStartsOn"
            )::text AS snapshot
       FROM "operations" o
      WHERE o."fleetId" = $1`,
    [LEGACY_FLEET_ID],
  );
  return rows[0]!.snapshot;
}

/** The week's columns, Monday first, each with the weekday it holds (0 = Sunday). */
const WEEKDAY_COLUMNS = [
  ["monday", 1],
  ["tuesday", 2],
  ["wednesday", 3],
  ["thursday", 4],
  ["friday", 5],
  ["saturday", 6],
  ["sunday", 0],
] as const;

/**
 * The first working week, into a database that has none: the compiled working
 * days DUE, the others the driver's, from the activity's first day — no
 * motorcycle can have entered service before it, and the first week also
 * speaks for every day before it. Its creation is on the trail. A database with a week is the
 * screens' and is left alone; the table is locked first, so two runs at once
 * write one week.
 */
async function writeFirstWeek(client: PoolClient, terms: OperationSeed): Promise<void> {
  await client.query(`LOCK TABLE "working_weeks" IN SHARE ROW EXCLUSIVE MODE`);
  const kinds = WEEKDAY_COLUMNS.map(([, weekday]) =>
    terms.workingDays.includes(weekday) ? "DUE" : "DRIVER",
  );
  const columns = WEEKDAY_COLUMNS.map(([column]) => `"${column}"`).join(", ");
  const { rows } = await client.query<{ id: string; snapshot: string }>(
    `INSERT INTO "working_weeks" ("id", "fleetId", "startsOn", ${columns})
     SELECT $1, o."fleetId", o."activityStartsOn", $3, $4, $5, $6, $7, $8, $9
       FROM "operations" o
      WHERE o."fleetId" = $2 AND NOT EXISTS (SELECT 1 FROM "working_weeks" WHERE "fleetId" = $2)
     RETURNING "id", (to_jsonb("working_weeks".*) - 'createdAt' - 'updatedAt')::text AS snapshot`,
    [uuidv7(), LEGACY_FLEET_ID, ...kinds],
  );
  const written = rows[0];
  if (!written) return;
  await client.query(
    `INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "lineageId", "after")
     VALUES ($1, 'CREATE', 'WorkingWeek', $2, $2, $3::jsonb)`,
    [uuidv7(), written.id, written.snapshot],
  );
}

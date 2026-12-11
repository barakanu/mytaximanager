-- Fleets are tenants.
--
-- Existing single-fleet books are moved under one fixed fleet id:
-- 00000000-0000-7000-8000-000000000001. The id is deliberately a constant so
-- every DEFAULT used for the backfill is clear and repeatable; that temporary
-- default is dropped, then replaced by `current_fleet()` so writers that omit
-- fleetId (Prisma's `@default(dbgenerated("current_fleet()"))`) land in the
-- active fleet and pass RLS.
--
-- Refuses more than one operations or fleet_settings row, and books that hold
-- accounts or motorcycles with no operations row. List offenders, read-only, by:
--
--   SELECT kind, detail
--     FROM (
--       VALUES
--         ('operations', (SELECT count(*)::text FROM operations),
--          (SELECT count(*) FROM operations) > 1),
--         ('fleet_settings', (SELECT count(*)::text FROM fleet_settings),
--          (SELECT count(*) FROM fleet_settings) > 1),
--         ('books-without-operations',
--          'users=' || (SELECT count(*) FROM users)::text
--            || ' motorcycles=' || (SELECT count(*) FROM motorcycles)::text,
--          (SELECT count(*) FROM operations) = 0
--            AND ((SELECT count(*) FROM users) > 0 OR (SELECT count(*) FROM motorcycles) > 0))
--     ) AS v(kind, detail, bad)
--    WHERE bad
--    ORDER BY kind;

-- ------------------------------------------------------------------- Types

CREATE TYPE "FleetStatus" AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED');
CREATE TYPE "FleetPlan" AS ENUM ('STARTER');

-- ------------------------------------------------------------------- Tables

CREATE TABLE "fleets" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "FleetStatus" NOT NULL DEFAULT 'TRIAL',
    "plan" "FleetPlan" NOT NULL DEFAULT 'STARTER',
    "trialEndsAt" TIMESTAMPTZ(3),
    "paidThroughOn" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "fleetId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "Role" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_job_runs" (
    "jobName" TEXT NOT NULL,
    "lastSucceededAt" TIMESTAMPTZ(3),
    "lastSucceededSlotAt" TIMESTAMPTZ(3),
    "failedSlotAt" TIMESTAMPTZ(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastFailedAt" TIMESTAMPTZ(3),
    "nextAttemptAt" TIMESTAMPTZ(3),
    "lastError" TEXT,

    CONSTRAINT "platform_job_runs_pkey" PRIMARY KEY ("jobName")
);

-- The three purge jobs are platform-wide. The four reminder/digest jobs become
-- per-fleet rows below.
INSERT INTO "platform_job_runs" (
    "jobName", "lastSucceededAt", "lastSucceededSlotAt", "failedSlotAt",
    "failedAttempts", "lastFailedAt", "nextAttemptAt", "lastError"
)
SELECT "jobName", "lastSucceededAt", "lastSucceededSlotAt", "failedSlotAt",
       "failedAttempts", "lastFailedAt", "nextAttemptAt", "lastError"
  FROM "scheduler_runs"
 WHERE "jobName" IN ('purge-sessions', 'purge-ephemera', 'purge-objects');

DELETE FROM "scheduler_runs"
 WHERE "jobName" IN ('purge-sessions', 'purge-ephemera', 'purge-objects');

-- ---------------------------------------------------------------- Backfill

DO $$
DECLARE
    migrated_fleet constant uuid := '00000000-0000-7000-8000-000000000001';
    operation_rows integer;
    settings_rows integer;
    account_rows integer;
    motorcycle_rows integer;
BEGIN
    SELECT count(*) INTO operation_rows FROM "operations";
    SELECT count(*) INTO settings_rows FROM "fleet_settings";
    SELECT count(*) INTO account_rows FROM "users";
    SELECT count(*) INTO motorcycle_rows FROM "motorcycles";

    IF operation_rows > 1 THEN
        RAISE EXCEPTION 'fleets_are_tenants expects exactly one operations row before the SaaS migration, found %', operation_rows;
    END IF;
    IF settings_rows > 1 THEN
        RAISE EXCEPTION 'fleets_are_tenants expects at most one fleet_settings row before the SaaS migration, found %', settings_rows;
    END IF;
    IF operation_rows = 0 AND (account_rows > 0 OR motorcycle_rows > 0) THEN
        RAISE EXCEPTION 'fleets_are_tenants found users or motorcycles but no operations row; provision operating terms before migrating';
    END IF;

    IF operation_rows = 1 OR settings_rows = 1 THEN
        INSERT INTO "fleets" ("id", "name", "status", "plan", "createdAt", "updatedAt")
        VALUES (migrated_fleet, 'Fleet', 'ACTIVE', 'STARTER', now(), now());

        INSERT INTO "memberships" ("id", "fleetId", "userId", "role", "isActive", "createdAt", "updatedAt")
        SELECT uuidv7(), migrated_fleet, u."id", u."role", u."isActive", u."createdAt", now()
          FROM "users" u;

        IF (SELECT count(*) FROM "memberships" WHERE "fleetId" = migrated_fleet) <> account_rows THEN
            RAISE EXCEPTION 'memberships_backfill_is_whole: every account must hold a membership of the fleet';
        END IF;
    END IF;
END;
$$;

-- ------------------------------------------------------------------- Keys

ALTER TABLE "assignments" DROP CONSTRAINT "assignments_driverId_fkey";
ALTER TABLE "assignments" DROP CONSTRAINT "assignments_motorcycleId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_contributionId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_driverId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_expenseId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_logEntryId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_motorcycleId_fkey";
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_revenueId_fkey";
ALTER TABLE "cash_counts" DROP CONSTRAINT "cash_counts_correctsId_fkey";
ALTER TABLE "contribution_transfers" DROP CONSTRAINT "contribution_transfers_contributionId_fkey";
ALTER TABLE "contributions" DROP CONSTRAINT "contributions_correctsId_fkey";
ALTER TABLE "debts" DROP CONSTRAINT "debts_correctsId_fkey";
ALTER TABLE "debts" DROP CONSTRAINT "debts_driverId_fkey";
ALTER TABLE "driver_papers" DROP CONSTRAINT "driver_papers_driverId_fkey";
ALTER TABLE "driver_suspensions" DROP CONSTRAINT "driver_suspensions_driverId_fkey";
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_correctsId_fkey";
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_debtId_fkey";
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_motorcycleId_fkey";
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_settledWithRevenueId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_cashCountId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_contributionId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_debtId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_expenseId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_payoutId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_repaymentId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_revenueId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_reversesId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_saleId_fkey";
ALTER TABLE "log_entries" DROP CONSTRAINT "log_entries_driverId_fkey";
ALTER TABLE "log_entries" DROP CONSTRAINT "log_entries_motorcycleId_fkey";
ALTER TABLE "motorcycle_papers" DROP CONSTRAINT "motorcycle_papers_motorcycleId_fkey";
ALTER TABLE "motorcycle_sales" DROP CONSTRAINT "motorcycle_sales_correctsId_fkey";
ALTER TABLE "motorcycle_sales" DROP CONSTRAINT "motorcycle_sales_motorcycleId_fkey";
ALTER TABLE "motorcycle_stand_downs" DROP CONSTRAINT "motorcycle_stand_downs_motorcycleId_fkey";
ALTER TABLE "motorcycle_terms" DROP CONSTRAINT "motorcycle_terms_motorcycleId_fkey";
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_correctsId_fkey";
ALTER TABLE "repayments" DROP CONSTRAINT "repayments_correctsId_fkey";
ALTER TABLE "repayments" DROP CONSTRAINT "repayments_debtId_fkey";
ALTER TABLE "revenues" DROP CONSTRAINT "revenues_arrearsDebtId_fkey";
ALTER TABLE "revenues" DROP CONSTRAINT "revenues_correctsId_fkey";
ALTER TABLE "revenues" DROP CONSTRAINT "revenues_driverId_fkey";
ALTER TABLE "revenues" DROP CONSTRAINT "revenues_motorcycleId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_driverId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_driverPaperId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_motorcycleId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_paperId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_previousId_fkey";
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_standDownId_fkey";

DROP INDEX "audit_events_occurredAt_id_idx";
DROP INDEX "cash_counts_date_idx";
DROP INDEX "cash_counts_one_live_per_account_day";
DROP INDEX "connection_events_occurredAt_id_idx";
DROP INDEX "contributions_date_idx";
DROP INDEX "debts_dueOn_idx";
DROP INDEX "debts_type_idx";
DROP INDEX "drivers_status_idx";
DROP INDEX "expenses_date_idx";
DROP INDEX "ledger_entries_account_date_idx";
DROP INDEX "ledger_entries_journal_idx";
DROP INDEX "log_entries_day_idx";
DROP INDEX "motorcycle_sales_date_idx";
DROP INDEX "motorcycles_number_key";
DROP INDEX "motorcycles_status_idx";
DROP INDEX "payouts_date_idx";
DROP INDEX "period_closings_closedThrough_key";
DROP INDEX "revenues_date_idx";
DROP INDEX "tasks_status_dueOn_idx";
DROP INDEX "working_weeks_startsOn_key";

DO $$
DECLARE
    migrated_fleet constant uuid := '00000000-0000-7000-8000-000000000001';
    required_tables text[] := ARRAY[
        'assignments',
        'attachments',
        'cash_counts',
        'contribution_transfers',
        'contributions',
        'debts',
        'driver_papers',
        'driver_suspensions',
        'drivers',
        'expenses',
        'ledger_entries',
        'log_entries',
        'motorcycle_papers',
        'motorcycle_sales',
        'motorcycle_stand_downs',
        'motorcycle_terms',
        'motorcycles',
        'notification_deliveries',
        'payouts',
        'period_closings',
        'repayments',
        'revenues',
        'scheduler_runs',
        'tasks',
        'upload_tickets',
        'working_weeks'
    ];
    nullable_tables text[] := ARRAY['audit_events', 'connection_events', 'sessions'];
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY required_tables LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN "fleetId" uuid NOT NULL DEFAULT %L', table_name, migrated_fleet);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN "fleetId" DROP DEFAULT', table_name);
    END LOOP;

    FOREACH table_name IN ARRAY nullable_tables LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN "fleetId" uuid DEFAULT %L', table_name, migrated_fleet);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN "fleetId" DROP DEFAULT', table_name);
    END LOOP;
END;
$$;

ALTER TABLE "fleet_settings"
  ADD COLUMN "fleetId" UUID NOT NULL DEFAULT '00000000-0000-7000-8000-000000000001',
  DROP CONSTRAINT "fleet_settings_pkey",
  DROP CONSTRAINT "fleet_settings_singleton",
  DROP COLUMN "id",
  ADD CONSTRAINT "fleet_settings_pkey" PRIMARY KEY ("fleetId");
ALTER TABLE "fleet_settings" ALTER COLUMN "fleetId" DROP DEFAULT;

ALTER TABLE "operations"
  ADD COLUMN "fleetId" UUID NOT NULL DEFAULT '00000000-0000-7000-8000-000000000001',
  DROP CONSTRAINT "operations_pkey",
  DROP CONSTRAINT "operations_singleton",
  DROP COLUMN "id",
  ADD CONSTRAINT "operations_pkey" PRIMARY KEY ("fleetId");
ALTER TABLE "operations" ALTER COLUMN "fleetId" DROP DEFAULT;

ALTER TABLE "notification_deliveries"
  DROP CONSTRAINT "notification_deliveries_pkey",
  ADD CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("fleetId", "jobName", "forDay", "userId");

ALTER TABLE "scheduler_runs"
  DROP CONSTRAINT "scheduler_runs_pkey",
  ADD CONSTRAINT "scheduler_runs_pkey" PRIMARY KEY ("fleetId", "jobName");

ALTER TABLE "users" DROP COLUMN "role";

-- ------------------------------------------------------------------ Indexes

CREATE INDEX "memberships_userId_idx" ON "memberships"("userId");
CREATE UNIQUE INDEX "memberships_fleetId_userId_key" ON "memberships"("fleetId", "userId");
CREATE INDEX "audit_events_fleetId_occurredAt_id_idx" ON "audit_events"("fleetId", "occurredAt" DESC, "id" DESC);
CREATE INDEX "cash_counts_fleetId_date_idx" ON "cash_counts"("fleetId", "date");
CREATE UNIQUE INDEX "cash_counts_fleetId_id_key" ON "cash_counts"("fleetId", "id");
CREATE UNIQUE INDEX "cash_counts_one_live_per_account_day" ON "cash_counts" ("fleetId", "account", "date") WHERE "voidedAt" IS NULL;
CREATE INDEX "connection_events_fleetId_occurredAt_id_idx" ON "connection_events"("fleetId", "occurredAt" DESC, "id" DESC);
CREATE UNIQUE INDEX "contribution_transfers_fleetId_contributionId_key" ON "contribution_transfers"("fleetId", "contributionId");
CREATE INDEX "contributions_fleetId_date_idx" ON "contributions"("fleetId", "date");
CREATE UNIQUE INDEX "contributions_fleetId_id_key" ON "contributions"("fleetId", "id");
CREATE INDEX "debts_fleetId_type_idx" ON "debts"("fleetId", "type");
CREATE INDEX "debts_fleetId_dueOn_idx" ON "debts"("fleetId", "dueOn");
CREATE UNIQUE INDEX "debts_fleetId_id_key" ON "debts"("fleetId", "id");
CREATE UNIQUE INDEX "driver_papers_fleetId_id_key" ON "driver_papers"("fleetId", "id");
CREATE INDEX "drivers_fleetId_status_idx" ON "drivers"("fleetId", "status");
CREATE UNIQUE INDEX "drivers_fleetId_id_key" ON "drivers"("fleetId", "id");
CREATE INDEX "expenses_fleetId_date_idx" ON "expenses"("fleetId", "date");
CREATE UNIQUE INDEX "expenses_fleetId_id_key" ON "expenses"("fleetId", "id");
CREATE UNIQUE INDEX "expenses_fleetId_debtId_key" ON "expenses"("fleetId", "debtId");
CREATE UNIQUE INDEX "expenses_fleetId_settledWithRevenueId_key" ON "expenses"("fleetId", "settledWithRevenueId");
CREATE INDEX "ledger_entries_fleetId_account_date_idx" ON "ledger_entries"("fleetId", "account", "date");
CREATE INDEX "ledger_entries_journal_idx" ON "ledger_entries"("fleetId", "date" DESC, "createdAt" DESC, "id" DESC);
CREATE UNIQUE INDEX "ledger_entries_fleetId_id_key" ON "ledger_entries"("fleetId", "id");
CREATE UNIQUE INDEX "ledger_entries_fleetId_reversesId_key" ON "ledger_entries"("fleetId", "reversesId");
CREATE INDEX "log_entries_fleetId_day_idx" ON "log_entries"("fleetId", "day");
CREATE UNIQUE INDEX "log_entries_fleetId_id_key" ON "log_entries"("fleetId", "id");
CREATE UNIQUE INDEX "motorcycle_papers_fleetId_id_key" ON "motorcycle_papers"("fleetId", "id");
CREATE INDEX "motorcycle_sales_fleetId_date_idx" ON "motorcycle_sales"("fleetId", "date");
CREATE UNIQUE INDEX "motorcycle_sales_fleetId_id_key" ON "motorcycle_sales"("fleetId", "id");
CREATE UNIQUE INDEX "motorcycle_stand_downs_fleetId_id_key" ON "motorcycle_stand_downs"("fleetId", "id");
CREATE INDEX "motorcycles_fleetId_status_idx" ON "motorcycles"("fleetId", "status");
CREATE UNIQUE INDEX "motorcycles_fleetId_number_key" ON "motorcycles"("fleetId", "number");
CREATE UNIQUE INDEX "motorcycles_fleetId_id_key" ON "motorcycles"("fleetId", "id");
CREATE INDEX "payouts_fleetId_date_idx" ON "payouts"("fleetId", "date");
CREATE UNIQUE INDEX "payouts_fleetId_id_key" ON "payouts"("fleetId", "id");
CREATE UNIQUE INDEX "period_closings_fleetId_closedThrough_key" ON "period_closings"("fleetId", "closedThrough");
CREATE UNIQUE INDEX "repayments_fleetId_id_key" ON "repayments"("fleetId", "id");
CREATE INDEX "revenues_fleetId_date_idx" ON "revenues"("fleetId", "date");
CREATE UNIQUE INDEX "revenues_fleetId_id_key" ON "revenues"("fleetId", "id");
CREATE UNIQUE INDEX "revenues_fleetId_arrearsDebtId_key" ON "revenues"("fleetId", "arrearsDebtId");
CREATE INDEX "tasks_fleetId_status_dueOn_idx" ON "tasks"("fleetId", "status", "dueOn");
CREATE UNIQUE INDEX "tasks_fleetId_id_key" ON "tasks"("fleetId", "id");
CREATE UNIQUE INDEX "tasks_fleetId_paperId_key" ON "tasks"("fleetId", "paperId");
CREATE UNIQUE INDEX "tasks_fleetId_driverPaperId_key" ON "tasks"("fleetId", "driverPaperId");
CREATE UNIQUE INDEX "tasks_fleetId_standDownId_key" ON "tasks"("fleetId", "standDownId");
CREATE UNIQUE INDEX "working_weeks_fleetId_startsOn_key" ON "working_weeks"("fleetId", "startsOn");

-- -------------------------------------------------------------- Constraints

ALTER TABLE "fleets"
  ADD CONSTRAINT "fleets_name_shape" CHECK (btrim("name") <> '' AND char_length("name") <= 120),
  ADD CONSTRAINT "fleets_trial_has_an_end" CHECK ("status" <> 'TRIAL' OR "trialEndsAt" IS NOT NULL);

ALTER TABLE "platform_job_runs"
  ADD CONSTRAINT "platform_job_runs_failed_attempts_non_negative" CHECK ("failedAttempts" >= 0),
  ADD CONSTRAINT "platform_job_runs_success_is_whole" CHECK (("lastSucceededAt" IS NULL) = ("lastSucceededSlotAt" IS NULL)),
  ADD CONSTRAINT "platform_job_runs_failure_is_whole" CHECK (
    ("failedAttempts" = 0 AND "failedSlotAt" IS NULL AND "nextAttemptAt" IS NULL)
    OR ("failedAttempts" > 0 AND "failedSlotAt" IS NOT NULL AND "nextAttemptAt" IS NOT NULL)
  );

-- ---------------------------------------------------------------- Functions

CREATE FUNCTION "current_fleet"() RETURNS uuid
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT nullif(current_setting('app.fleet_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION "books_hold_amounts"(fleet uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM "motorcycles" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "motorcycle_terms" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "revenues" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "expenses" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "contributions" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "contribution_transfers" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "debts" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "repayments" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "motorcycle_sales" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "payouts" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "cash_counts" WHERE "fleetId" = fleet)
        OR EXISTS (SELECT 1 FROM "ledger_entries" WHERE "fleetId" = fleet);
$$;

DROP FUNCTION "books_hold_amounts"();

CREATE OR REPLACE FUNCTION "refuse_currency_change_once_money_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."currencyCode", NEW."minorUnitExponent")
         IS DISTINCT FROM (OLD."currencyCode", OLD."minorUnitExponent")
       AND "books_hold_amounts"(NEW."fleetId") THEN
        RAISE EXCEPTION 'operations_currency_fixed_once_money_exists: the currency cannot change once an amount is recorded, every stored amount being a bare integer in it'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_currency_fixed_once_money_exists';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "refuse_time_zone_change_once_money_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."timeZone" IS DISTINCT FROM OLD."timeZone" AND "books_hold_amounts"(NEW."fleetId") THEN
        RAISE EXCEPTION 'operations_time_zone_fixed_once_money_exists: the time zone cannot change once an amount is recorded, every stored day being read in it'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_time_zone_fixed_once_money_exists';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "earliest_recorded_fact"(fleet uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT LEAST(
        (SELECT min("date") FROM "ledger_entries" WHERE "fleetId" = fleet),
        (SELECT min("occurredOn") FROM "ledger_entries" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "revenues" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "expenses" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "contributions" WHERE "fleetId" = fleet),
        (SELECT min("contractedOn") FROM "debts" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "repayments" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "motorcycle_sales" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "payouts" WHERE "fleetId" = fleet),
        (SELECT min("date") FROM "cash_counts" WHERE "fleetId" = fleet),
        (SELECT min("acquiredOn") FROM "motorcycles" WHERE "fleetId" = fleet),
        (SELECT min("enteredServiceOn") FROM "motorcycles" WHERE "fleetId" = fleet),
        (SELECT min("joinedOn") FROM "drivers" WHERE "fleetId" = fleet),
        (SELECT min("startsOn") FROM "assignments" WHERE "fleetId" = fleet),
        (SELECT min("startsOn") FROM "motorcycle_stand_downs" WHERE "fleetId" = fleet),
        (SELECT min("startsOn") FROM "driver_suspensions" WHERE "fleetId" = fleet),
        (SELECT min("day") FROM "log_entries" WHERE "fleetId" = fleet)
    );
$$;

DROP FUNCTION "earliest_recorded_fact"();

CREATE OR REPLACE FUNCTION "refuse_activity_start_after_a_fact"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    earliest date := "earliest_recorded_fact"(NEW."fleetId");
BEGIN
    IF earliest IS NOT NULL AND NEW."activityStartsOn" > earliest THEN
        RAISE EXCEPTION 'operations_activity_starts_before_every_fact: the activity cannot start on % when a fact is dated %', NEW."activityStartsOn", earliest
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_activity_starts_before_every_fact';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "refuse_fact_before_activity_start"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    field text;
    dated date;
    earliest date;
    earliest_field text;
    starts date;
BEGIN
    FOREACH field IN ARRAY TG_ARGV LOOP
        dated := (to_jsonb(NEW) ->> field)::date;
        IF dated IS NOT NULL
           AND (TG_OP = 'INSERT' OR dated IS DISTINCT FROM (to_jsonb(OLD) ->> field)::date)
           AND (earliest IS NULL OR dated < earliest) THEN
            earliest := dated;
            earliest_field := field;
        END IF;
    END LOOP;
    IF earliest IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT "activityStartsOn" INTO starts FROM "operations" WHERE "fleetId" = NEW."fleetId" FOR SHARE;
    IF starts IS NOT NULL AND earliest < starts THEN
        RAISE EXCEPTION '%: the activity starts on %; %.% is dated %', TG_NAME, to_char(starts, 'YYYY-MM-DD'), TG_TABLE_NAME, earliest_field, to_char(earliest, 'YYYY-MM-DD')
          USING ERRCODE = 'check_violation', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "reject_posting_in_closed_period"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    closed DATE;
BEGIN
    SELECT max("closedThrough") INTO closed FROM "period_closings" WHERE "fleetId" = NEW."fleetId";
    IF closed IS NOT NULL AND NEW."date" <= closed THEN
        RAISE EXCEPTION 'The books are closed through %; post on a later day', closed;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "check_period_closing"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    latest DATE;
    fleet_today DATE;
BEGIN
    SELECT max("closedThrough") INTO latest FROM "period_closings" WHERE "fleetId" = NEW."fleetId";
    IF latest IS NOT NULL AND NEW."closedThrough" <= latest THEN
        RAISE EXCEPTION 'The books are already closed through %', latest;
    END IF;
    SELECT (now() AT TIME ZONE "timeZone")::date INTO fleet_today FROM "operations" WHERE "fleetId" = NEW."fleetId";
    IF fleet_today IS NOT NULL AND NEW."closedThrough" >= fleet_today THEN
        RAISE EXCEPTION 'A period can only be closed through a day that is over';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "check_attachment_subject_frozen"() RETURNS trigger AS $$
DECLARE
    closed_through DATE;
    subject_day DATE;
    subject_voided TIMESTAMPTZ;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."driverId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "drivers" d WHERE d."fleetId" = NEW."fleetId" AND d."id" = NEW."driverId" AND d."anonymizedAt" IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'A driver whose personal data was erased takes no new documents';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."revenueId" IS NOT NULL THEN
        SELECT r."date", r."voidedAt" INTO subject_day, subject_voided
          FROM "revenues" r WHERE r."fleetId" = OLD."fleetId" AND r."id" = OLD."revenueId";
    ELSIF OLD."expenseId" IS NOT NULL THEN
        SELECT e."date", e."voidedAt" INTO subject_day, subject_voided
          FROM "expenses" e WHERE e."fleetId" = OLD."fleetId" AND e."id" = OLD."expenseId";
    ELSIF OLD."contributionId" IS NOT NULL THEN
        SELECT c."date", c."voidedAt" INTO subject_day, subject_voided
          FROM "contributions" c WHERE c."fleetId" = OLD."fleetId" AND c."id" = OLD."contributionId";
    ELSIF OLD."logEntryId" IS NOT NULL THEN
        SELECT l."day", NULL INTO subject_day, subject_voided
          FROM "log_entries" l WHERE l."fleetId" = OLD."fleetId" AND l."id" = OLD."logEntryId";
    ELSE
        RETURN OLD;
    END IF;

    IF subject_voided IS NOT NULL THEN
        RAISE EXCEPTION 'A voided record keeps its documents';
    END IF;
    SELECT max(pc."closedThrough") INTO closed_through FROM "period_closings" pc WHERE pc."fleetId" = OLD."fleetId";
    IF closed_through IS NOT NULL AND subject_day IS NOT NULL AND subject_day <= closed_through THEN
        RAISE EXCEPTION 'A record in a closed period keeps its documents';
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;
ALTER FUNCTION "check_attachment_subject_frozen"() SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION "check_partner_is_active"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM 1 FROM "memberships" m
      JOIN "users" u ON u."id" = m."userId"
     WHERE m."fleetId" = NEW."fleetId"
       AND m."userId" = NEW."partnerId"
       AND m."role" IN ('PARTNER', 'MANAGER_PARTNER')
       AND m."isActive" AND u."isActive";
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A new % row names an active partner of its fleet', TG_TABLE_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "copy_actor_role"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."actorRole" IS NULL AND NEW."fleetId" IS NOT NULL THEN
        SELECT m."role"::text INTO NEW."actorRole"
          FROM "memberships" m
         WHERE m."fleetId" = NEW."fleetId"
           AND m."userId" = (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "connection_event_scrub_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."fleetId" IS DISTINCT FROM OLD."fleetId"
       OR NEW."kind" IS DISTINCT FROM OLD."kind"
       OR NEW."actorRole" IS DISTINCT FROM OLD."actorRole"
       OR NEW."occurredAt" IS DISTINCT FROM OLD."occurredAt"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
        RAISE EXCEPTION 'Connection events are append-only except for scrubbing personal fields';
    END IF;
    IF (NEW."ipAddress" IS NOT NULL AND OLD."ipAddress" IS DISTINCT FROM NEW."ipAddress")
       OR (NEW."userAgent" IS NOT NULL AND OLD."userAgent" IS DISTINCT FROM NEW."userAgent")
    THEN
        RAISE EXCEPTION 'Connection event personal fields may only be cleared, not rewritten';
    END IF;
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------ Table guards

CREATE TRIGGER "fleets_timestamps_are_maintained" BEFORE UPDATE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "fleets_are_not_deleted" BEFORE DELETE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Fleets cannot be deleted');
CREATE TRIGGER "fleets_refuse_truncate" BEFORE TRUNCATE ON "fleets"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "memberships_facts_are_immutable" BEFORE UPDATE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('role', 'isActive', 'updatedAt');
CREATE TRIGGER "memberships_timestamps_are_maintained" BEFORE UPDATE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "memberships_are_not_deleted" BEFORE DELETE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Memberships cannot be deleted; deactivate them instead');
CREATE TRIGGER "memberships_refuse_truncate" BEFORE TRUNCATE ON "memberships"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "platform_job_runs_refuse_truncate" BEFORE TRUNCATE ON "platform_job_runs"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- -------------------------------------------------------------- Foreign keys

ALTER TABLE "memberships" ADD CONSTRAINT "memberships_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "scheduler_runs" ADD CONSTRAINT "scheduler_runs_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_fleetId_userId_fkey" FOREIGN KEY ("fleetId", "userId") REFERENCES "memberships"("fleetId", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "connection_events" ADD CONSTRAINT "connection_events_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycles" ADD CONSTRAINT "motorcycles_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_terms" ADD CONSTRAINT "motorcycle_terms_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_terms" ADD CONSTRAINT "motorcycle_terms_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_stand_downs" ADD CONSTRAINT "motorcycle_stand_downs_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_stand_downs" ADD CONSTRAINT "motorcycle_stand_downs_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_papers" ADD CONSTRAINT "motorcycle_papers_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_papers" ADD CONSTRAINT "motorcycle_papers_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_papers" ADD CONSTRAINT "driver_papers_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_papers" ADD CONSTRAINT "driver_papers_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_suspensions" ADD CONSTRAINT "driver_suspensions_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_suspensions" ADD CONSTRAINT "driver_suspensions_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_fleetId_arrearsDebtId_fkey" FOREIGN KEY ("fleetId", "arrearsDebtId") REFERENCES "debts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "revenues"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_fleetId_debtId_fkey" FOREIGN KEY ("fleetId", "debtId") REFERENCES "debts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_fleetId_settledWithRevenueId_fkey" FOREIGN KEY ("fleetId", "settledWithRevenueId") REFERENCES "revenues"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "expenses"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "contributions"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contribution_transfers" ADD CONSTRAINT "contribution_transfers_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contribution_transfers" ADD CONSTRAINT "contribution_transfers_fleetId_contributionId_fkey" FOREIGN KEY ("fleetId", "contributionId") REFERENCES "contributions"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "debts" ADD CONSTRAINT "debts_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "debts" ADD CONSTRAINT "debts_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "debts" ADD CONSTRAINT "debts_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "debts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_fleetId_debtId_fkey" FOREIGN KEY ("fleetId", "debtId") REFERENCES "debts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "repayments"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_revenueId_fkey" FOREIGN KEY ("fleetId", "revenueId") REFERENCES "revenues"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_expenseId_fkey" FOREIGN KEY ("fleetId", "expenseId") REFERENCES "expenses"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_contributionId_fkey" FOREIGN KEY ("fleetId", "contributionId") REFERENCES "contributions"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_repaymentId_fkey" FOREIGN KEY ("fleetId", "repaymentId") REFERENCES "repayments"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_debtId_fkey" FOREIGN KEY ("fleetId", "debtId") REFERENCES "debts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_saleId_fkey" FOREIGN KEY ("fleetId", "saleId") REFERENCES "motorcycle_sales"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_payoutId_fkey" FOREIGN KEY ("fleetId", "payoutId") REFERENCES "payouts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_cashCountId_fkey" FOREIGN KEY ("fleetId", "cashCountId") REFERENCES "cash_counts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_fleetId_reversesId_fkey" FOREIGN KEY ("fleetId", "reversesId") REFERENCES "ledger_entries"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_expenseId_fkey" FOREIGN KEY ("fleetId", "expenseId") REFERENCES "expenses"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_revenueId_fkey" FOREIGN KEY ("fleetId", "revenueId") REFERENCES "revenues"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_contributionId_fkey" FOREIGN KEY ("fleetId", "contributionId") REFERENCES "contributions"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_fleetId_logEntryId_fkey" FOREIGN KEY ("fleetId", "logEntryId") REFERENCES "log_entries"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "upload_tickets" ADD CONSTRAINT "upload_tickets_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "operations" ADD CONSTRAINT "operations_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "fleet_settings" ADD CONSTRAINT "fleet_settings_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "working_weeks" ADD CONSTRAINT "working_weeks_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "motorcycle_sales"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "payouts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_fleetId_correctsId_fkey" FOREIGN KEY ("fleetId", "correctsId") REFERENCES "cash_counts"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_motorcycleId_fkey" FOREIGN KEY ("fleetId", "motorcycleId") REFERENCES "motorcycles"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_driverId_fkey" FOREIGN KEY ("fleetId", "driverId") REFERENCES "drivers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_previousId_fkey" FOREIGN KEY ("fleetId", "previousId") REFERENCES "tasks"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_paperId_fkey" FOREIGN KEY ("fleetId", "paperId") REFERENCES "motorcycle_papers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_driverPaperId_fkey" FOREIGN KEY ("fleetId", "driverPaperId") REFERENCES "driver_papers"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_fleetId_standDownId_fkey" FOREIGN KEY ("fleetId", "standDownId") REFERENCES "motorcycle_stand_downs"("fleetId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------------- RLS

DO $$
DECLARE
    required_tables text[] := ARRAY[
        'assignments',
        'attachments',
        'cash_counts',
        'contribution_transfers',
        'contributions',
        'debts',
        'driver_papers',
        'driver_suspensions',
        'drivers',
        'expenses',
        'ledger_entries',
        'log_entries',
        'motorcycle_papers',
        'motorcycle_sales',
        'motorcycle_stand_downs',
        'motorcycle_terms',
        'motorcycles',
        'notification_deliveries',
        'payouts',
        'period_closings',
        'repayments',
        'revenues',
        'scheduler_runs',
        'tasks',
        'upload_tickets',
        'working_weeks',
        'operations',
        'fleet_settings'
    ];
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY required_tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('CREATE POLICY "fleet_rows" ON %I USING ("fleetId" = (SELECT "current_fleet"())) WITH CHECK ("fleetId" = (SELECT "current_fleet"()))', table_name);
    END LOOP;
END;
$$;

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
-- SELECT must allow a null fleetId: INSERT … RETURNING is checked against the
-- SELECT policy, and platform rows (no fleet yet) carry a null.
CREATE POLICY "fleet_reads" ON "audit_events" FOR SELECT
  USING ("fleetId" IS NULL OR "fleetId" = (SELECT "current_fleet"()));
CREATE POLICY "fleet_or_no_fleet_writes" ON "audit_events" FOR INSERT
  WITH CHECK ("fleetId" IS NULL OR "fleetId" = (SELECT "current_fleet"()));
CREATE POLICY "erasure_scrubs_everywhere" ON "audit_events" FOR UPDATE
  USING (true) WITH CHECK (true);

ALTER TABLE "connection_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fleet_reads" ON "connection_events" FOR SELECT
  USING ("fleetId" IS NULL OR "fleetId" = (SELECT "current_fleet"()));
CREATE POLICY "fleet_or_no_fleet_writes" ON "connection_events" FOR INSERT
  WITH CHECK ("fleetId" IS NULL OR "fleetId" = (SELECT "current_fleet"()));
CREATE POLICY "erasure_scrubs_everywhere" ON "connection_events" FOR UPDATE
  USING (true) WITH CHECK (true);

-- Writers omit fleetId; the session's active fleet fills it (and RLS checks it).
DO $$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'assignments',
        'attachments',
        'audit_events',
        'cash_counts',
        'connection_events',
        'contribution_transfers',
        'contributions',
        'debts',
        'driver_papers',
        'driver_suspensions',
        'drivers',
        'expenses',
        'fleet_settings',
        'ledger_entries',
        'log_entries',
        'memberships',
        'motorcycle_papers',
        'motorcycle_sales',
        'motorcycle_stand_downs',
        'motorcycle_terms',
        'motorcycles',
        'notification_deliveries',
        'operations',
        'payouts',
        'period_closings',
        'repayments',
        'revenues',
        'scheduler_runs',
        'sessions',
        'tasks',
        'upload_tickets',
        'working_weeks'
    ] LOOP
        EXECUTE format(
            'ALTER TABLE %I ALTER COLUMN "fleetId" SET DEFAULT "current_fleet"()',
            table_name
        );
    END LOOP;
END;
$$;

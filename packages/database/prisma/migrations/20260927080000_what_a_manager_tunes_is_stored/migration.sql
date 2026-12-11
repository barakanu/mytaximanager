-- What a manager tunes is stored, and the fleet's structural terms are edited
-- rather than compiled (ADR 2026-09-27, decision 4).
--
-- `fleet_settings` is one row: the reminder hours, the warning windows, the
-- papers every motorcycle must carry, the report thresholds, the takings
-- confirmation rate, the default language and the mail sender's name. Each
-- was a literal in the code; the row is written here with those same figures,
-- which are also the columns' defaults and the domain's
-- `DEFAULT_FLEET_SETTINGS`. None is a rule of the books: they decide what is
-- reminded, flagged and coloured, never what is recorded. The application
-- reads and updates the row and never inserts or deletes one.
--
-- `operations` keeps its columns. What changes is who writes them: the
-- migrate step now creates the row when it is absent and never rewrites it,
-- and Settings edits the time zone, the currency and the peg. Two triggers
-- hold what the services check first:
--
-- - the currency (code and minor-unit exponent) cannot change once an amount
--   is recorded anywhere. Amounts are stored as bare integers in it: a new
--   currency, or a new exponent, would change what every one of them means;
-- - a time zone is one PostgreSQL knows too, since the reports and the closing
--   read the fleet's day with `AT TIME ZONE`.
--
-- Safe on existing books: a table is created and filled with one row, and two
-- triggers guard later updates of `operations`; no row is rewritten.
--
-- Rules only over what this migration adds: no row written before can break them.

-- CreateTable
CREATE TABLE "fleet_settings" (
    "id" TEXT NOT NULL DEFAULT 'current',
    "missingRevenueRemindAt" INTEGER NOT NULL DEFAULT 1140,
    "overdueDebtsRemindAt" INTEGER NOT NULL DEFAULT 1155,
    "fleetAttentionRemindAt" INTEGER NOT NULL DEFAULT 450,
    "remindersFrom" DATE,
    "earlierMissingRevenueRemindAt" INTEGER,
    "earlierOverdueDebtsRemindAt" INTEGER,
    "earlierFleetAttentionRemindAt" INTEGER,
    "paperWarningDays" INTEGER NOT NULL DEFAULT 30,
    "expectedPaperKinds" TEXT[] DEFAULT ARRAY['INSURANCE']::TEXT[],
    "taskSoonDays" INTEGER NOT NULL DEFAULT 7,
    "debtSoonDays" INTEGER NOT NULL DEFAULT 7,
    "catchUpDays" INTEGER NOT NULL DEFAULT 21,
    "targetMetRate" INTEGER NOT NULL DEFAULT 85,
    "completenessGoodFrom" INTEGER NOT NULL DEFAULT 100,
    "completenessFairFrom" INTEGER NOT NULL DEFAULT 95,
    "completenessPoorFrom" INTEGER NOT NULL DEFAULT 80,
    "paybackHorizonWeeks" INTEGER NOT NULL DEFAULT 156,
    "confirmTakingsFromRate" INTEGER NOT NULL DEFAULT 200,
    "defaultLocale" TEXT NOT NULL DEFAULT 'fr',
    "mailSenderName" TEXT NOT NULL DEFAULT 'MyTaxiManager',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleet_settings_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "fleet_settings" ADD CONSTRAINT "fleet_settings_defaultLocale_fkey" FOREIGN KEY ("defaultLocale") REFERENCES "locales"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------ Guarantees

-- The bounds are `FLEET_SETTING_BOUNDS` in `@mtm/domain`, which the forms
-- refuse on first.
ALTER TABLE "fleet_settings"
  ADD CONSTRAINT "fleet_settings_singleton" CHECK ("id" = 'current'),
  ADD CONSTRAINT "fleet_settings_reminder_times" CHECK (
    "missingRevenueRemindAt" BETWEEN 0 AND 1439
    AND "overdueDebtsRemindAt" BETWEEN 0 AND 1439
    AND "fleetAttentionRemindAt" BETWEEN 0 AND 1439
  ),
  -- A change of the hours is dated: the day it applies from and the hours in
  -- force before it, all together or none.
  ADD CONSTRAINT "fleet_settings_reminders_dated_whole" CHECK (
    ("remindersFrom" IS NULL AND "earlierMissingRevenueRemindAt" IS NULL
      AND "earlierOverdueDebtsRemindAt" IS NULL AND "earlierFleetAttentionRemindAt" IS NULL)
    OR ("remindersFrom" IS NOT NULL
      AND "earlierMissingRevenueRemindAt" IS NOT NULL
      AND "earlierOverdueDebtsRemindAt" IS NOT NULL
      AND "earlierFleetAttentionRemindAt" IS NOT NULL
      AND "earlierMissingRevenueRemindAt" BETWEEN 0 AND 1439
      AND "earlierOverdueDebtsRemindAt" BETWEEN 0 AND 1439
      AND "earlierFleetAttentionRemindAt" BETWEEN 0 AND 1439)
  ),
  ADD CONSTRAINT "fleet_settings_windows" CHECK (
    "paperWarningDays" BETWEEN 0 AND 365
    AND "taskSoonDays" BETWEEN 1 AND 90
    AND "debtSoonDays" BETWEEN 1 AND 90
    AND "catchUpDays" BETWEEN 1 AND 90
  ),
  ADD CONSTRAINT "fleet_settings_expected_paper_kinds_known" CHECK (
    "expectedPaperKinds" IS NOT NULL
    AND "expectedPaperKinds" <@ ARRAY['INSURANCE', 'REGISTRATION', 'INSPECTION', 'ROAD_TAX', 'OTHER']::TEXT[]
  ),
  ADD CONSTRAINT "fleet_settings_thresholds" CHECK (
    "targetMetRate" BETWEEN 1 AND 100
    AND "paybackHorizonWeeks" BETWEEN 1 AND 1040
    AND "confirmTakingsFromRate" BETWEEN 101 AND 1000
  ),
  -- The bands rise towards "complete", or a record could read as good and as
  -- alarming at once.
  ADD CONSTRAINT "fleet_settings_completeness_bands_rise" CHECK (
    0 <= "completenessPoorFrom"
    AND "completenessPoorFrom" <= "completenessFairFrom"
    AND "completenessFairFrom" <= "completenessGoodFrom"
    AND "completenessGoodFrom" <= 100
  ),
  -- Written into a mail header: nothing that closes the name or starts
  -- another header.
  ADD CONSTRAINT "fleet_settings_mail_sender_name" CHECK (
    length("mailSenderName") BETWEEN 1 AND 100
    AND "mailSenderName" = btrim("mailSenderName")
    AND "mailSenderName" !~ '[<>"[:cntrl:]]'
  );

-- Whether the books hold an amount anywhere: every table with an amount
-- column is named, and a motorcycle carries a purchase price and its terms a
-- target, so the first one counts. The one list, read by the trigger below and
-- by the Settings form that says why the currency can no longer change.
CREATE FUNCTION "books_hold_amounts"() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM "motorcycles")
        OR EXISTS (SELECT 1 FROM "motorcycle_terms")
        OR EXISTS (SELECT 1 FROM "revenues")
        OR EXISTS (SELECT 1 FROM "expenses")
        OR EXISTS (SELECT 1 FROM "contributions")
        OR EXISTS (SELECT 1 FROM "contribution_transfers")
        OR EXISTS (SELECT 1 FROM "debts")
        OR EXISTS (SELECT 1 FROM "repayments")
        OR EXISTS (SELECT 1 FROM "motorcycle_sales")
        OR EXISTS (SELECT 1 FROM "payouts")
        OR EXISTS (SELECT 1 FROM "ledger_entries");
$$;

-- The currency of the books cannot change once they hold an amount.
CREATE FUNCTION "refuse_currency_change_once_money_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."currencyCode", NEW."minorUnitExponent")
         IS DISTINCT FROM (OLD."currencyCode", OLD."minorUnitExponent")
       AND "books_hold_amounts"() THEN
        -- The name leads the message: the driver hands the application the
        -- message, not the constraint a trigger names.
        RAISE EXCEPTION 'operations_currency_fixed_once_money_exists: the currency cannot change once an amount is recorded, every stored amount being a bare integer in it'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_currency_fixed_once_money_exists';
    END IF;
    RETURN NEW;
END;
$$;

-- A zone PostgreSQL cannot read would break every report and the closing,
-- which read the fleet's day with `AT TIME ZONE`.
CREATE FUNCTION "refuse_unknown_time_zone"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM now() AT TIME ZONE NEW."timeZone";
    RETURN NEW;
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE EXCEPTION 'operations_time_zone_known: unknown time zone "%"', NEW."timeZone"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_time_zone_known';
END;
$$;

-- Named so the refusals fire before the timestamps' repair.
CREATE TRIGGER "operations_currency_fixed_once_money_exists" BEFORE UPDATE OF "currencyCode", "minorUnitExponent" ON "operations"
  FOR EACH ROW EXECUTE FUNCTION "refuse_currency_change_once_money_exists"();
CREATE TRIGGER "operations_time_zone_known" BEFORE INSERT OR UPDATE OF "timeZone" ON "operations"
  FOR EACH ROW EXECUTE FUNCTION "refuse_unknown_time_zone"();

CREATE TRIGGER "fleet_settings_timestamps_are_maintained" BEFORE UPDATE ON "fleet_settings"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "fleet_settings_refuse_truncate" BEFORE TRUNCATE ON "fleet_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ------------------------------------------------------------------- Seed

-- The figures the code held as literals, which the columns' defaults say.
INSERT INTO "fleet_settings" ("id") VALUES ('current');

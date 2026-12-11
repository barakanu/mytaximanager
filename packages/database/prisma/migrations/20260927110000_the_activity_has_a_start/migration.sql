-- The business has a first day (ADR 2026-09-27, the activity start bounds
-- every calendar).
--
-- `operations."activityStartsOn"` is a fact about the business, kept with its
-- terms: no fact is dated before it, and every calendar — the day's screen,
-- the week, the month's statement, a period, the first closing — stops there.
-- Until now the calendars ran back without end, and the month's statement
-- offered months years before the fleet existed.
--
-- `earliest_recorded_fact()` is the one list of what counts as a fact dated
-- in the business: a ledger line (by its date and by the day it tells of), a
-- money document, a motorcycle bought or put into service, a driver joining,
-- a period declared (an assignment, an immobilisation, a suspension) and a
-- logbook entry. Not a plan: a task's due day, a debt's due date, a paper's
-- issue or expiry. Not a setting either: a motorcycle's first terms and the
-- first working week speak for every day before them, whatever day they are
-- dated. Read by the trigger below, by the services that refuse a later start
-- before writing it, and here.
--
-- Filled with the earliest of those facts; a database that holds none takes
-- the day its terms were written, in the fleet's own zone. The fill is on the
-- trail, as an UPDATE of the terms the application explains
-- (`system:activityStartDerived`). A new database gets its start from
-- `upsert-terms` the same way.
--
-- Safe on existing books: one column is added and filled from rows already
-- there, which it can only precede; no fact is rewritten.
--
-- Rules only over what this migration adds: no row written before can break them.

-- AlterTable
ALTER TABLE "operations" ADD COLUMN "activityStartsOn" DATE;

-- ------------------------------------------------------------ Guarantees

-- The earliest day a fact of the business is dated, or NULL on empty books.
-- `LEAST` passes over the NULL of an empty table.
CREATE FUNCTION "earliest_recorded_fact"() RETURNS date
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT LEAST(
        (SELECT min("date") FROM "ledger_entries"),
        (SELECT min("occurredOn") FROM "ledger_entries"),
        (SELECT min("date") FROM "revenues"),
        (SELECT min("date") FROM "expenses"),
        (SELECT min("date") FROM "contributions"),
        (SELECT min("contractedOn") FROM "debts"),
        (SELECT min("date") FROM "repayments"),
        (SELECT min("date") FROM "motorcycle_sales"),
        (SELECT min("date") FROM "payouts"),
        (SELECT min("acquiredOn") FROM "motorcycles"),
        (SELECT min("enteredServiceOn") FROM "motorcycles"),
        (SELECT min("joinedOn") FROM "drivers"),
        (SELECT min("startsOn") FROM "assignments"),
        (SELECT min("startsOn") FROM "motorcycle_stand_downs"),
        (SELECT min("startsOn") FROM "driver_suspensions"),
        (SELECT min("day") FROM "log_entries")
    );
$$;

-- The activity cannot start after a fact it holds: moved later than the
-- earliest one, it would leave that fact outside the business.
CREATE FUNCTION "refuse_activity_start_after_a_fact"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    earliest date := "earliest_recorded_fact"();
BEGIN
    IF earliest IS NOT NULL AND NEW."activityStartsOn" > earliest THEN
        -- The name leads the message: the driver hands the application the
        -- message, not the constraint a trigger names.
        RAISE EXCEPTION 'operations_activity_starts_before_every_fact: the activity cannot start on % when a fact is dated %', NEW."activityStartsOn", earliest
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_activity_starts_before_every_fact';
    END IF;
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------- Fill

-- The trail keeps the row as `snapshotFor("Operation", …)` does: every
-- column, the peg as its digits.
WITH was AS (
  SELECT o."id",
         jsonb_build_object(
           'id', o."id",
           'timeZone', o."timeZone",
           'currencyCode', o."currencyCode",
           'minorUnitExponent', o."minorUnitExponent",
           'defaultDailyTarget', o."defaultDailyTarget",
           'defaultMaintenanceShare', o."defaultMaintenanceShare",
           'foreignCurrencyCode', o."foreignCurrencyCode",
           'foreignMinorUnitExponent', o."foreignMinorUnitExponent",
           'pegScaled', o."pegScaled"::text
         ) AS snapshot
    FROM "operations" o
),
filled AS (
  UPDATE "operations" o
     SET "activityStartsOn" = COALESCE(
           "earliest_recorded_fact"(),
           (o."createdAt" AT TIME ZONE o."timeZone")::date
         )
  RETURNING o."id", o."activityStartsOn"
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "before", "after")
SELECT gen_random_uuid(), 'UPDATE', 'Operation', f."id",
       'system:activityStartDerived', f."id",
       w.snapshot,
       w.snapshot || jsonb_build_object('activityStartsOn', f."activityStartsOn")
  FROM filled f
  JOIN was w ON w."id" = f."id";

ALTER TABLE "operations" ALTER COLUMN "activityStartsOn" SET NOT NULL;

-- Named so the refusal fires before the timestamps' repair.
CREATE TRIGGER "operations_activity_starts_before_every_fact" BEFORE INSERT OR UPDATE OF "activityStartsOn" ON "operations"
  FOR EACH ROW EXECUTE FUNCTION "refuse_activity_start_after_a_fact"();

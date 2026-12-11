-- No fact is dated before the activity's first day, in the database as in
-- the services (ADR 2026-09-27, the activity has a first day).
--
-- The services refuse a fact dated before `operations."activityStartsOn"`
-- (`assertNotBeforeActivityStart`), and a trigger refuses a first day moved
-- after a fact (`operations_activity_starts_before_every_fact`). Between the
-- two, a fact written while the first day was being moved later — checked
-- against the day the service had read, or cached — could land before the
-- new first day, and nothing would refuse it.
--
-- Each table `earliest_recorded_fact()` reads now refuses, on insert and on
-- an update that moves one of those days, a day before the first one. The
-- trigger reads the first day `FOR SHARE`: a move of it in flight holds the
-- row (`FOR NO KEY UPDATE`, taken first by the terms' writer), so the fact
-- waits and is judged against the day that move leaves; and a fact in
-- flight holds the row shared until it commits, so a move waits for it and
-- then finds it among the facts. A plan (a due day, a paper's dates) and a
-- dated setting (a motorcycle's terms, the working week) are not facts and
-- are not guarded, as `earliest_recorded_fact()` does not read them.
--
-- The refusal leads with the trigger's name and says the first day as
-- `YYYY-MM-DD`, which the database package reads back
-- (`activityStartRefusal`) so the reader is told what the services say.
--
-- Safe on existing books: triggers only, which judge rows written from now
-- on. A row already written is on or after the first day, which the
-- operations trigger has held since the column exists.

-- ------------------------------------------------------------ Guarantees

-- The days named in the trigger's arguments, judged against the first day.
-- An update is judged only on a day it moves: a correction of a fact's other
-- columns takes no lock on the terms.
CREATE FUNCTION "refuse_fact_before_activity_start"() RETURNS trigger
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
    SELECT "activityStartsOn" INTO starts FROM "operations" FOR SHARE;
    IF starts IS NOT NULL AND earliest < starts THEN
        -- The name leads the message, then the first day in a shape the
        -- application reads back: the driver hands over the message, not
        -- the constraint a trigger names.
        RAISE EXCEPTION '%: the activity starts on %; %.% is dated %', TG_NAME, to_char(starts, 'YYYY-MM-DD'), TG_TABLE_NAME, earliest_field, to_char(earliest, 'YYYY-MM-DD')
          USING ERRCODE = 'check_violation', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_entries_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date", "occurredOn" ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date', 'occurredOn');
CREATE TRIGGER "revenues_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "expenses_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "contributions_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "debts_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "contractedOn" ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('contractedOn');
CREATE TRIGGER "repayments_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "motorcycle_sales_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "payouts_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');
CREATE TRIGGER "motorcycles_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "acquiredOn", "enteredServiceOn" ON "motorcycles"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('acquiredOn', 'enteredServiceOn');
CREATE TRIGGER "drivers_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "joinedOn" ON "drivers"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('joinedOn');
CREATE TRIGGER "assignments_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "startsOn" ON "assignments"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('startsOn');
CREATE TRIGGER "motorcycle_stand_downs_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "startsOn" ON "motorcycle_stand_downs"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('startsOn');
CREATE TRIGGER "driver_suspensions_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "startsOn" ON "driver_suspensions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('startsOn');
CREATE TRIGGER "log_entries_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "day" ON "log_entries"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('day');

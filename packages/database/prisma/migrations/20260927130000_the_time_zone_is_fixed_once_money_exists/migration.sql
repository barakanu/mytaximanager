-- The time zone is fixed once the books hold an amount, like the currency
-- (ADR 2026-09-27-hardening-after-the-audit, §1; amends 2026-09-27-what-lasts-
-- is-dated-and-one-rule-says-what-a-day-owes, §4).
--
-- The books store days as dates and instants as instants, and the fleet's zone
-- is what joins the two: the day a revenue was typed on, "today" for the next
-- entry, the end of a day a balance "as it stood" is cut at, the hour a
-- reminder fires. A new zone does not move a stored date; it moves every one of
-- those readings under it, so a report run the day after the change reads
-- different figures for a week nobody touched. Settings already refuses the
-- change once an amount is recorded; this is the rule under it, for a write
-- that raced the first amount into the books and for a hand edit.
--
-- The list of tables is `books_hold_amounts()`, the one the currency's trigger
-- and the Settings form read. The peg is not fixed: it converts what is sent
-- from now on, and a contribution keeps the amounts it was written with.
--
-- Safe on existing books: a trigger guards later updates of `operations`; no
-- row is read or rewritten.

-- The time zone of the books cannot change once they hold an amount.
CREATE FUNCTION "refuse_time_zone_change_once_money_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."timeZone" IS DISTINCT FROM OLD."timeZone" AND "books_hold_amounts"() THEN
        -- The name leads the message: the driver hands the application the
        -- message, not the constraint a trigger names.
        RAISE EXCEPTION 'operations_time_zone_fixed_once_money_exists: the time zone cannot change once an amount is recorded, every stored day being read in it'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'operations_time_zone_fixed_once_money_exists';
    END IF;
    RETURN NEW;
END;
$$;

-- Named so it fires before the zone's own check and the timestamps' repair:
-- a zone that may not change is refused for that, whatever it names.
CREATE TRIGGER "operations_time_zone_fixed_once_money_exists" BEFORE UPDATE OF "timeZone" ON "operations"
  FOR EACH ROW EXECUTE FUNCTION "refuse_time_zone_change_once_money_exists"();

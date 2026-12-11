-- A fleet that opens its books already owns motorcycles, bought and on the
-- road for months, ridden by drivers who joined long before. The day each was
-- bought, put into service or taken by a driver is the fleet's history, not an
-- entry in its books: it moves no money and owes no takings before the books'
-- first day, since every calendar stops there. Refusing it left a new fleet
-- two ways out, both wrong: type today for a purchase made in March, or move
-- the first day back to March and find seven months of days to record.
--
-- The days of money and of work stay judged by the first day: ledger lines,
-- takings, expenses, contributions, debts, repayments, sales, payouts, cash
-- counts, stand-downs, suspensions and logbook entries.
--
-- Nothing stored is rewritten, and nothing written before can break a rule
-- that is only lifted.

DROP TRIGGER "motorcycles_dated_from_the_activity_start" ON "motorcycles";
DROP TRIGGER "drivers_dated_from_the_activity_start" ON "drivers";
DROP TRIGGER "assignments_dated_from_the_activity_start" ON "assignments";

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
        (SELECT min("startsOn") FROM "motorcycle_stand_downs" WHERE "fleetId" = fleet),
        (SELECT min("startsOn") FROM "driver_suspensions" WHERE "fleetId" = fleet),
        (SELECT min("day") FROM "log_entries" WHERE "fleetId" = fleet)
    );
$$;

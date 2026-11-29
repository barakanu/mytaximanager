-- A transfer's two legs are posted on one day, about one day.
--
-- `check_transfer_group_balances` judged a transfer's legs at commit by their
-- count and their sum, not by their day: one leg on the day it was about and
-- the other on the next open day would pass, and the two accounts would
-- disagree for a day about money that never left the operation. The services
-- post both legs in one call, which refuses legs of two days ("The lines of
-- one movement must be about the same day"); the database now says it too,
-- whoever writes.
--
-- The check runs again whenever a line joins the group — the reversal of a
-- leg included — so a transfer already written with legs of two days could
-- never be voided afterwards. The ledger is never rewritten: this migration
-- refuses to run over such a transfer and names the rule, and a person
-- decides. They are listed, read-only, by:
--
--   SELECT "groupId",
--          array_agg(date ORDER BY account) AS posted,
--          array_agg("occurredOn" ORDER BY account) AS about
--     FROM ledger_entries
--    WHERE kind = 'TRANSFER' AND "groupId" IS NOT NULL
--    GROUP BY "groupId"
--   HAVING count(DISTINCT date) > 1
--       OR count(DISTINCT COALESCE("occurredOn", date)) > 1;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders FROM (
        SELECT 1
          FROM "ledger_entries"
         WHERE "kind" = 'TRANSFER' AND "groupId" IS NOT NULL
         GROUP BY "groupId"
        HAVING count(DISTINCT "date") > 1
            OR count(DISTINCT COALESCE("occurredOn", "date")) > 1
    ) split;
    IF offenders > 0 THEN
        RAISE EXCEPTION 'A transfer''s two legs are posted on one day, about one day, and % transfer(s) are not. List them with the query at the top of this migration; the ledger is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

-- At commit, a transfer is two legs that cancel out, of one day, voided whole.
CREATE OR REPLACE FUNCTION "check_transfer_group_balances"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    legs INTEGER;
    net BIGINT;
    reversed INTEGER;
    posted_days INTEGER;
    days_about INTEGER;
BEGIN
    SELECT COUNT(*),
           COALESCE(SUM(l."amount"), 0),
           COUNT(*) FILTER (
               WHERE EXISTS (SELECT 1 FROM "ledger_entries" r WHERE r."reversesId" = l."id")
           ),
           COUNT(DISTINCT l."date"),
           COUNT(DISTINCT COALESCE(l."occurredOn", l."date"))
      INTO legs, net, reversed, posted_days, days_about
      FROM "ledger_entries" l
     WHERE l."groupId" = NEW."groupId" AND l."kind" = 'TRANSFER';

    IF legs = 0 THEN
        RETURN NULL;
    END IF;
    IF legs <> 2 OR net <> 0 THEN
        RAISE EXCEPTION 'A transfer is exactly two legs that cancel out';
    END IF;
    IF posted_days <> 1 OR days_about <> 1 THEN
        RAISE EXCEPTION 'A transfer''s two legs are posted on one day, about one day';
    END IF;
    IF reversed <> 0 AND reversed <> legs THEN
        RAISE EXCEPTION 'A transfer is voided whole: both of its legs are reversed together';
    END IF;
    RETURN NULL;
END;
$$;

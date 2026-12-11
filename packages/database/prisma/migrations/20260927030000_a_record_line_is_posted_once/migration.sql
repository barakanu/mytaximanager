-- A record's line is posted once, said by indexes instead of a read.
--
-- `check_ledger_line_matches_its_record` refused a second original line of a
-- record by reading the ledger first, without a lock. The services hold the
-- posting lock, but two writers that do not — a maintenance script run twice
-- at once — could each find nothing and each post, and the record would carry
-- its figure twice. A partial unique index per kind of record says the same
-- rule lock-free, whoever writes: one line per record (per account, for a
-- day's takings, which splits between cash and the maintenance fund). The
-- trigger keeps every other check it makes and stops reading.
--
-- Rows already written could break the rule only through that race. The
-- ledger is never rewritten, so this migration refuses to run over them and
-- names the rule; a person decides what the second line was. They are listed,
-- read-only, by:
--
--   SELECT kind,
--          COALESCE("revenueId", "expenseId", "contributionId", "repaymentId",
--                   "debtId", "saleId", "payoutId") AS "recordId",
--          CASE WHEN kind = 'REVENUE' THEN account END AS account,
--          count(*) AS lines
--     FROM ledger_entries
--    WHERE "reversesId" IS NULL
--      AND kind IN ('REVENUE', 'EXPENSE', 'CONTRIBUTION', 'REPAYMENT', 'LOAN', 'SALE', 'PAYOUT')
--    GROUP BY 1, 2, 3
--   HAVING count(*) > 1;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders FROM (
        SELECT 1
          FROM "ledger_entries"
         WHERE "reversesId" IS NULL
           AND "kind" IN ('REVENUE', 'EXPENSE', 'CONTRIBUTION', 'REPAYMENT', 'LOAN', 'SALE', 'PAYOUT')
         GROUP BY "kind",
                  COALESCE("revenueId", "expenseId", "contributionId", "repaymentId",
                           "debtId", "saleId", "payoutId"),
                  CASE WHEN "kind" = 'REVENUE' THEN "account" END
        HAVING count(*) > 1
    ) doubled;
    IF offenders > 0 THEN
        RAISE EXCEPTION 'A record''s ledger line is posted once, and % record(s) carry a second one. List them with the query at the top of this migration; the ledger is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

CREATE UNIQUE INDEX "ledger_entries_revenue_is_posted_once" ON "ledger_entries" ("revenueId", "account")
  WHERE "kind" = 'REVENUE' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_expense_is_posted_once" ON "ledger_entries" ("expenseId")
  WHERE "kind" = 'EXPENSE' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_contribution_is_posted_once" ON "ledger_entries" ("contributionId")
  WHERE "kind" = 'CONTRIBUTION' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_repayment_is_posted_once" ON "ledger_entries" ("repaymentId")
  WHERE "kind" = 'REPAYMENT' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_loan_is_posted_once" ON "ledger_entries" ("debtId")
  WHERE "kind" = 'LOAN' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_sale_is_posted_once" ON "ledger_entries" ("saleId")
  WHERE "kind" = 'SALE' AND "reversesId" IS NULL;
CREATE UNIQUE INDEX "ledger_entries_payout_is_posted_once" ON "ledger_entries" ("payoutId")
  WHERE "kind" = 'PAYOUT' AND "reversesId" IS NULL;

-- A line carries its record's amount and account, is about its record's own
-- day, and is never posted against a voided record. That it is posted once is
-- the indexes' to say, above.
CREATE OR REPLACE FUNCTION "check_ledger_line_matches_its_record"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $_$
DECLARE
    source_id UUID;
    record_day DATE;
    record_voided TIMESTAMPTZ;
    expected_amount INTEGER;
    expected_account "Account";
BEGIN
    CASE NEW."kind"
    WHEN 'REVENUE' THEN
        source_id := NEW."revenueId";
        SELECT r."date", r."voidedAt",
               CASE NEW."account" WHEN 'CASH' THEN r."cashShare" ELSE r."maintenanceShare" END,
               NEW."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "revenues" r WHERE r."id" = NEW."revenueId";
    WHEN 'EXPENSE' THEN
        source_id := NEW."expenseId";
        SELECT e."date", e."voidedAt", -e."amount", e."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "expenses" e WHERE e."id" = NEW."expenseId";
    WHEN 'CONTRIBUTION' THEN
        source_id := NEW."contributionId";
        SELECT c."date", c."voidedAt", c."amount", 'CASH'::"Account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "contributions" c WHERE c."id" = NEW."contributionId";
    WHEN 'REPAYMENT' THEN
        source_id := NEW."repaymentId";
        -- A voided debt voids nothing by itself, but it takes no new money.
        SELECT r."date", COALESCE(r."voidedAt", d."voidedAt"),
               CASE d."type" WHEN 'DRIVER_LOAN' THEN r."amount" ELSE -r."amount" END,
               r."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "repayments" r JOIN "debts" d ON d."id" = r."debtId"
         WHERE r."id" = NEW."repaymentId";
    WHEN 'LOAN' THEN
        source_id := NEW."debtId";
        -- Only an advance to a driver pays money out when it is opened; a
        -- supplier balance is a liability and moves no cash until repaid.
        SELECT d."contractedOn", d."voidedAt", -d."initialAmount", NEW."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "debts" d WHERE d."id" = NEW."debtId" AND d."type" = 'DRIVER_LOAN';
        IF NOT FOUND AND NEW."debtId" IS NOT NULL THEN
            RAISE EXCEPTION 'A LOAN line pays out a driver advance, and nothing else';
        END IF;
    WHEN 'SALE' THEN
        source_id := NEW."saleId";
        SELECT s."date", s."voidedAt", s."amount", s."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "motorcycle_sales" s WHERE s."id" = NEW."saleId";
    WHEN 'PAYOUT' THEN
        source_id := NEW."payoutId";
        SELECT p."date", p."voidedAt", -p."amount", p."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "payouts" p WHERE p."id" = NEW."payoutId";
    ELSE
        RETURN NEW;
    END CASE;

    -- A line naming no record at all is refused by the shape check, by name.
    IF source_id IS NULL THEN
        RETURN NEW;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A % line documents a record that does not exist', NEW."kind";
    END IF;
    IF record_voided IS NOT NULL THEN
        RAISE EXCEPTION 'A % line cannot be posted against a voided record', NEW."kind";
    END IF;
    IF NEW."amount" <> expected_amount OR NEW."account" <> expected_account THEN
        RAISE EXCEPTION 'A % line carries its record''s amount and account', NEW."kind";
    END IF;
    IF COALESCE(NEW."occurredOn", NEW."date") <> record_day THEN
        RAISE EXCEPTION 'A % line is about its record''s own day', NEW."kind";
    END IF;

    RETURN NEW;
END;
$_$;

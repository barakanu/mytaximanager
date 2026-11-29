-- A line that names a count is judged as it is posted, and a count is an
-- amount the books hold.
--
-- A count's gap was judged once, at the commit of the transaction that wrote
-- the count (`check_record_is_posted`). `check_ledger_line_matches_its_record`
-- — which holds every other record's line to its record as the line is
-- inserted — never saw it: its trigger leaves every ADJUSTMENT out, because a
-- manual adjustment names no record. So a line could name a count afterwards
-- and be taken: any amount, on either account, about any day, against a count
-- that matched the books and posted nothing, or one that was voided since.
-- The line is now judged like any other record's: its count stands, it
-- carries the count's gap on the count's account, it is about the day that
-- was counted, and it gives the count's reason. A count that matched has no
-- gap, so no line can name it at all. A reversal is not judged here, as no
-- reversal is: it mirrors the line it cancels (`check_ledger_reversal`).
--
-- `books_hold_amounts()` — the one list behind "the currency and the time
-- zone are fixed once the books hold an amount" — names every table with an
-- amount column, and did not name `cash_counts`.
--
-- No row is refused. The table a count sits in and the column that names it
-- arrive with the migration before this one, and the two ship together: no
-- database holds a count's line written between them. A database that is
-- still before the baseline has no count for the bridge's preflight to read.
-- `schema.prisma` does not change: functions and one trigger, nothing for
-- Prisma to see.

-- ------------------------------------------------------------ Guarantees

-- A line carries its record's amount and account, is about its record's own
-- day, and is never posted against a voided record. A count's gap is such a
-- line, and gives the count's reason besides. That a line is posted once is
-- the indexes' to say.
CREATE OR REPLACE FUNCTION "check_ledger_line_matches_its_record"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $_$
DECLARE
    source_id UUID;
    record_day DATE;
    record_voided TIMESTAMPTZ;
    expected_amount INTEGER;
    expected_account "Account";
    count_note TEXT;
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
    WHEN 'ADJUSTMENT' THEN
        -- A count's gap: the trigger sends no other adjustment here, a manual
        -- one naming a group and no record.
        source_id := NEW."cashCountId";
        SELECT c."date", c."voidedAt", c."variance", c."account", c."note"
          INTO record_day, record_voided, expected_amount, expected_account, count_note
          FROM "cash_counts" c WHERE c."id" = NEW."cashCountId";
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
    -- No line is of zero, so the amount below would refuse this one too: said
    -- apart, because "no line at all" is the rule, not "another amount".
    IF NEW."kind" = 'ADJUSTMENT' AND expected_amount = 0 THEN
        RAISE EXCEPTION 'A cash count that matches the books posts no line';
    END IF;
    IF NEW."amount" <> expected_amount OR NEW."account" <> expected_account THEN
        RAISE EXCEPTION 'A % line carries its record''s amount and account', NEW."kind";
    END IF;
    IF COALESCE(NEW."occurredOn", NEW."date") <> record_day THEN
        RAISE EXCEPTION 'A % line is about its record''s own day', NEW."kind";
    END IF;
    IF NEW."kind" = 'ADJUSTMENT' AND NEW."note" IS DISTINCT FROM count_note THEN
        RAISE EXCEPTION 'A cash count''s line gives the reason its count gives';
    END IF;

    RETURN NEW;
END;
$_$;

-- The same trigger, now reached by the one adjustment that names a record.
-- A manual adjustment, a transfer and a reversal still pass it by.
DROP TRIGGER "ledger_entries_tally_with_their_record" ON "ledger_entries";
CREATE TRIGGER "ledger_entries_tally_with_their_record" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW WHEN (
    NEW."reversesId" IS NULL
    AND (NEW."kind" NOT IN ('TRANSFER', 'ADJUSTMENT', 'REVERSAL') OR NEW."cashCountId" IS NOT NULL)
  )
  EXECUTE FUNCTION "check_ledger_line_matches_its_record"();

-- Whether the books hold an amount anywhere: every table with an amount
-- column is named, a count's among them. The one list, read by the triggers
-- that fix the currency and the time zone and by the Settings form that says
-- why neither can change any more.
CREATE OR REPLACE FUNCTION "books_hold_amounts"() RETURNS boolean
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
        OR EXISTS (SELECT 1 FROM "cash_counts")
        OR EXISTS (SELECT 1 FROM "ledger_entries");
$$;

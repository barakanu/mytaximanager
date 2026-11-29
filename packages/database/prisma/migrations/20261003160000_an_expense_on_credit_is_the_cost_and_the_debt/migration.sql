-- A cost on credit is the expense and a supplier debt, and posts nothing
-- until the debt is repaid.
--
-- Safe on existing books: every expense already written has an account and
-- no debt, so "paid XOR owed" and "posted for the amount" still hold. No row
-- is rewritten. They are listed, read-only, by:
--
--   SELECT id
--     FROM expenses
--    WHERE "account" IS NULL;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders FROM "expenses" WHERE "account" IS NULL;
    IF offenders > 0 THEN
        RAISE EXCEPTION 'A cost is paid from an account or owed as a supplier debt, and % expense(s) have neither. List them with the query at the top of this migration; a person decides.', offenders;
    END IF;
END;
$$;

-- AlterTable
ALTER TABLE "expenses" ALTER COLUMN "account" DROP NOT NULL;
ALTER TABLE "expenses" ALTER COLUMN "account" DROP DEFAULT;
ALTER TABLE "expenses" ADD COLUMN "debtId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "expenses_debtId_key" ON "expenses"("debtId");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_debtId_fkey"
  FOREIGN KEY ("debtId") REFERENCES "debts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------ Guarantees

-- Paid from an account, or owed as a supplier debt, never both and never neither.
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_paid_xor_owed" CHECK (
    ("account" IS NULL) <> ("debtId" IS NULL)
  );

-- A new paid expense is posted for its amount. A cost on credit posts nothing
-- and names a live supplier debt of the same amount and day.
CREATE OR REPLACE FUNCTION "check_record_is_posted"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    expected BIGINT;
    posted BIGINT;
BEGIN
    CASE TG_TABLE_NAME
    WHEN 'revenues' THEN
        SELECT r."cashShare" + r."maintenanceShare" INTO expected FROM "revenues" r WHERE r."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."revenueId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'expenses' THEN
        SELECT CASE WHEN e."debtId" IS NOT NULL THEN 0 ELSE -e."amount" END INTO expected
          FROM "expenses" e WHERE e."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."expenseId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'contributions' THEN
        SELECT c."amount" INTO expected FROM "contributions" c WHERE c."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."contributionId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'repayments' THEN
        SELECT CASE d."type" WHEN 'DRIVER_LOAN' THEN r."amount" ELSE -r."amount" END INTO expected
          FROM "repayments" r JOIN "debts" d ON d."id" = r."debtId" WHERE r."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."repaymentId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'debts' THEN
        SELECT CASE d."type" WHEN 'DRIVER_LOAN' THEN -d."initialAmount" ELSE 0 END INTO expected
          FROM "debts" d WHERE d."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."debtId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'motorcycle_sales' THEN
        SELECT s."amount" INTO expected FROM "motorcycle_sales" s WHERE s."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."saleId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'payouts' THEN
        SELECT -p."amount" INTO expected FROM "payouts" p WHERE p."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."payoutId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'cash_counts' THEN
        SELECT c."variance" INTO expected FROM "cash_counts" c WHERE c."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."cashCountId" = NEW."id" AND l."reversesId" IS NULL;
    END CASE;

    IF posted IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'A new % row must be posted to the ledger in the same transaction, for exactly what it moves', TG_TABLE_NAME;
    END IF;
    IF TG_TABLE_NAME = 'cash_counts' THEN
        IF NEW."variance" <> 0 AND NOT EXISTS (
            SELECT 1 FROM "ledger_entries" l
             WHERE l."cashCountId" = NEW."id"
               AND l."kind" = 'ADJUSTMENT'
               AND l."reversesId" IS NULL
               AND l."account" = NEW."account"
               AND l."amount" = NEW."variance"
               AND COALESCE(l."occurredOn", l."date") = NEW."date"
               AND l."note" IS NOT DISTINCT FROM NEW."note"
        ) THEN
            RAISE EXCEPTION 'A cash count''s adjustment carries its variance, its account and its day';
        END IF;
    END IF;
    IF TG_TABLE_NAME = 'expenses' THEN
        IF NEW."debtId" IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM "debts" d
             WHERE d."id" = NEW."debtId"
               AND d."type" = 'SUPPLIER'
               AND d."initialAmount" = NEW."amount"
               AND d."contractedOn" = NEW."date"
               AND d."voidedAt" IS NULL
        ) THEN
            RAISE EXCEPTION 'A cost on credit is written with a live supplier debt of the same amount and day';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

-- A line carries its record's amount and account, is about its record's own
-- day, and is never posted against a voided record — nor against a cost on
-- credit. That one is judged at the commit of the transaction that wrote it
-- (`check_record_is_posted`), and posts nothing; this is what refuses a line
-- that names it afterwards, in a transaction of its own. The cost has no
-- account for the line to be held to, so without the refusal below any
-- account would do: cash would leave for a bill that is still owed, and leave
-- a second time when the debt is repaid.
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
    -- A cost on credit names no account, and a comparison with no account is
    -- neither true nor false: the check below would let the line through. Said
    -- apart, because "no line at all" is the rule, not "another account".
    IF NEW."kind" = 'EXPENSE' AND expected_account IS NULL THEN
        RAISE EXCEPTION 'A cost on credit posts no line: cash moves when its supplier debt is repaid';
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

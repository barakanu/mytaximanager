-- A cash loan names who lent it, and its money arrives when it is opened.
--
-- The rules of the type the migration before this one adds. They are not in
-- that migration because PostgreSQL does not let a value added to an enum be
-- used before the transaction that added it has committed (55P04, "unsafe use
-- of new value"), and a migration is applied as one transaction: the CHECK
-- below names 'CASH_LOAN', and written beside the ALTER TYPE it stopped
-- `prisma migrate deploy` on every database that had not yet applied it.
--
-- Safe on existing books: no row uses CASH_LOAN before that migration, the two
-- ship together, and the party CHECK still holds for SUPPLIER and DRIVER_LOAN
-- as written. No row is rewritten. They are listed, read-only, by:
--
--   SELECT id
--     FROM debts
--    WHERE CASE "type"
--            WHEN 'SUPPLIER' THEN "counterparty" IS NULL OR btrim("counterparty") = ''
--            WHEN 'DRIVER_LOAN' THEN "counterparty" IS NOT NULL AND "driverId" IS NOT NULL
--            ELSE false
--          END;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders FROM "debts"
     WHERE CASE "type"
             WHEN 'SUPPLIER' THEN "counterparty" IS NULL OR btrim("counterparty") = ''
             WHEN 'DRIVER_LOAN' THEN "counterparty" IS NOT NULL AND "driverId" IS NOT NULL
             ELSE false
           END;
    IF offenders > 0 THEN
        RAISE EXCEPTION 'A supplier bill names who is owed, an advance names its driver, and % debt(s) do not. List them with the query at the top of this migration; a person decides.', offenders;
    END IF;
END;
$$;

-- A supplier bill and a cash loan name who they are owed to; a cash loan
-- names nobody as a driver. An advance still names its driver by id, never
-- by a typed copy of the name.
ALTER TABLE "debts" DROP CONSTRAINT "debts_counterparty_matches_type";
ALTER TABLE "debts"
  ADD CONSTRAINT "debts_counterparty_matches_type" CHECK (
    CASE "type"
      WHEN 'SUPPLIER' THEN "counterparty" IS NOT NULL AND btrim("counterparty") <> ''
      WHEN 'CASH_LOAN' THEN "counterparty" IS NOT NULL AND btrim("counterparty") <> ''
                            AND "driverId" IS NULL
      WHEN 'DRIVER_LOAN' THEN "counterparty" IS NULL OR "driverId" IS NULL
    END
  );

-- A LOAN line is cash leaving as an advance or arriving as a cash loan.
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_kind_has_its_shape";
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_kind_has_its_shape" CHECK (
    CASE "kind"
      WHEN 'REVENUE' THEN "revenueId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'EXPENSE' THEN "expenseId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'CONTRIBUTION' THEN "contributionId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'REPAYMENT' THEN "repaymentId" IS NOT NULL AND "reversesId" IS NULL
      WHEN 'LOAN' THEN "debtId" IS NOT NULL AND "amount" <> 0 AND "reversesId" IS NULL
      WHEN 'SALE' THEN "saleId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'PAYOUT' THEN "payoutId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'TRANSFER' THEN "groupId" IS NOT NULL AND "reversesId" IS NULL
        AND "revenueId" IS NULL AND "expenseId" IS NULL AND "contributionId" IS NULL
        AND "repaymentId" IS NULL AND "debtId" IS NULL AND "saleId" IS NULL AND "payoutId" IS NULL
        AND "cashCountId" IS NULL
      WHEN 'ADJUSTMENT' THEN "reversesId" IS NULL
        AND "revenueId" IS NULL AND "expenseId" IS NULL AND "contributionId" IS NULL
        AND "repaymentId" IS NULL AND "debtId" IS NULL AND "saleId" IS NULL AND "payoutId" IS NULL
        AND "note" IS NOT NULL AND btrim("note") <> ''
        AND (
          ("groupId" IS NOT NULL AND "cashCountId" IS NULL)
          OR ("groupId" IS NULL AND "cashCountId" IS NOT NULL)
        )
      WHEN 'REVERSAL' THEN "reversesId" IS NOT NULL
    END
  );

-- ------------------------------------------------------------ Guarantees

-- An advance posts cash out; a cash loan posts cash in; a supplier bill
-- posts nothing until it is repaid.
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
        SELECT CASE d."type"
                 WHEN 'DRIVER_LOAN' THEN -d."initialAmount"
                 WHEN 'CASH_LOAN' THEN d."initialAmount"
                 ELSE 0
               END INTO expected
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

-- A LOAN line opens an advance (cash out) or a cash loan (cash in).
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
        SELECT r."date", COALESCE(r."voidedAt", d."voidedAt"),
               CASE d."type" WHEN 'DRIVER_LOAN' THEN r."amount" ELSE -r."amount" END,
               r."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "repayments" r JOIN "debts" d ON d."id" = r."debtId"
         WHERE r."id" = NEW."repaymentId";
    WHEN 'LOAN' THEN
        source_id := NEW."debtId";
        SELECT d."contractedOn", d."voidedAt",
               CASE d."type" WHEN 'DRIVER_LOAN' THEN -d."initialAmount" ELSE d."initialAmount" END,
               NEW."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "debts" d
         WHERE d."id" = NEW."debtId" AND d."type" IN ('DRIVER_LOAN', 'CASH_LOAN');
        IF NOT FOUND AND NEW."debtId" IS NOT NULL THEN
            RAISE EXCEPTION 'A LOAN line opens a driver advance or a cash loan, and nothing else';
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
        source_id := NEW."cashCountId";
        SELECT c."date", c."voidedAt", c."variance", c."account", c."note"
          INTO record_day, record_voided, expected_amount, expected_account, count_note
          FROM "cash_counts" c WHERE c."id" = NEW."cashCountId";
    ELSE
        RETURN NEW;
    END CASE;

    IF source_id IS NULL THEN
        RETURN NEW;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A % line documents a record that does not exist', NEW."kind";
    END IF;
    IF record_voided IS NOT NULL THEN
        RAISE EXCEPTION 'A % line cannot be posted against a voided record', NEW."kind";
    END IF;
    IF NEW."kind" = 'EXPENSE' AND expected_account IS NULL THEN
        RAISE EXCEPTION 'A cost on credit posts no line: cash moves when its supplier debt is repaid';
    END IF;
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

-- A repayment on a liability pays cash out; collecting an advance brings it in.
CREATE OR REPLACE FUNCTION "check_ledger_reversal"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    original "ledger_entries"%ROWTYPE;
BEGIN
    IF NEW."reversesId" IS NULL THEN
        IF NEW."kind" = 'REPAYMENT' THEN
            PERFORM 1
              FROM "repayments" r
              JOIN "debts" d ON d."id" = r."debtId"
             WHERE r."id" = NEW."repaymentId"
               AND ((d."type" <> 'DRIVER_LOAN' AND NEW."amount" < 0)
                 OR (d."type" = 'DRIVER_LOAN' AND NEW."amount" > 0));
            IF NOT FOUND THEN
                RAISE EXCEPTION 'A repayment pays cash out on what the fleet owes and brings it in on a driver advance';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    SELECT * INTO original FROM "ledger_entries" WHERE "id" = NEW."reversesId";
    IF original."reversesId" IS NOT NULL THEN
        RAISE EXCEPTION 'A reversal cannot itself be reversed';
    END IF;
    IF original."account" <> NEW."account" THEN
        RAISE EXCEPTION 'A reversal must target the same account as the original entry';
    END IF;
    IF original."amount" + NEW."amount" <> 0 THEN
        RAISE EXCEPTION 'A reversal must carry the exact opposite amount of the original entry';
    END IF;
    IF NEW."date" < original."date" THEN
        RAISE EXCEPTION 'A reversal cannot be dated before the entry it cancels';
    END IF;
    IF NEW."revenueId" IS DISTINCT FROM original."revenueId"
       OR NEW."expenseId" IS DISTINCT FROM original."expenseId"
       OR NEW."contributionId" IS DISTINCT FROM original."contributionId"
       OR NEW."repaymentId" IS DISTINCT FROM original."repaymentId"
       OR NEW."debtId" IS DISTINCT FROM original."debtId"
       OR NEW."saleId" IS DISTINCT FROM original."saleId"
       OR NEW."payoutId" IS DISTINCT FROM original."payoutId"
       OR NEW."cashCountId" IS DISTINCT FROM original."cashCountId"
       OR NEW."groupId" IS DISTINCT FROM original."groupId"
    THEN
        RAISE EXCEPTION 'A reversal documents the same record as the entry it cancels';
    END IF;
    RETURN NEW;
END;
$$;

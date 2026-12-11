-- A cost paid out of a day's takings, before the rest was handed over.
--
-- Safe on existing books: the column is new, so every expense already written
-- has it null. No row is rewritten. The unique index, the foreign key and the
-- check all name that column, and a null never breaks them.
--
-- Rules only over what this migration adds: no row written before can break them.

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN "settledWithRevenueId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "expenses_settledWithRevenueId_key" ON "expenses"("settledWithRevenueId");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_settledWithRevenueId_fkey"
  FOREIGN KEY ("settledWithRevenueId") REFERENCES "revenues"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Paid from an account when it was settled from the takings: not owed, and
-- not both. The match to the day's revenue is the trigger below, which a
-- CHECK cannot express.
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_from_takings_is_paid" CHECK (
    "settledWithRevenueId" IS NULL OR ("account" IS NOT NULL AND "debtId" IS NULL)
  );

-- A cost settled from the takings names that day's revenue, the same
-- motorcycle, and no more than the takings. It posts its amount, as any
-- paid expense does: the revenue posted the gross, and this takes back the
-- part that never reached the drawer.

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
        SELECT CASE WHEN d."type" IN ('DRIVER_LOAN', 'DRIVER_ARREARS') THEN r."amount" ELSE -r."amount" END INTO expected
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
        IF NEW."settledWithRevenueId" IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM "revenues" r
             WHERE r."id" = NEW."settledWithRevenueId"
               AND r."date" = NEW."date"
               AND r."motorcycleId" = NEW."motorcycleId"
               AND r."amount" >= NEW."amount"
               AND NEW."account" IS NOT NULL
               AND NEW."debtId" IS NULL
        ) THEN
            RAISE EXCEPTION 'expenses_from_takings_match_the_day: a cost paid from the takings is that day, that motorcycle, and no more than the takings'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'expenses_from_takings_match_the_day';
        END IF;
    END IF;
    -- Nested, not one condition: this function runs for every money table,
    -- and a field of NEW that the table does not have is refused when the
    -- statement is planned, even on a branch that would not have run.
    IF TG_TABLE_NAME = 'revenues' THEN
      IF NEW."arrearsDebtId" IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM "debts" d
             WHERE d."id" = NEW."arrearsDebtId"
               AND d."type" = 'DRIVER_ARREARS'
               AND d."voidedAt" IS NULL
               AND d."driverId" IS NOT NULL
               AND d."driverId" = NEW."driverId"
               AND d."contractedOn" = NEW."date"
               AND d."initialAmount" = NEW."target" - NEW."amount"
               AND NEW."type" NOT IN ('FULL_DAY', 'HALF_DAY')
               AND (NEW."reason" IS NULL OR NEW."reason" NOT IN ('MAINTENANCE', 'PUBLIC_HOLIDAY', 'GRANTED_DAY'))
        ) THEN
            RAISE EXCEPTION 'revenues_are_posted: a shortfall owed is the gap under the target, for the driver of that day'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'revenues_are_posted';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

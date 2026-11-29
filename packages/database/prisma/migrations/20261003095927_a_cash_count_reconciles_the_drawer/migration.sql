-- A count of one account on one day reconciles the drawer with the books.
--
-- The count freezes what was counted and what the account held through that
-- day. The gap is an adjustment posted against the count — or no line, when
-- the drawer matches — so the books come to what was counted. A correction
-- voids the count and writes a successor, and the balance is read again after
-- the old gap has been reversed.
--
-- Safe on existing books: a new table, and a nullable column on the ledger.
-- Every line already written has the column null, so the shape of an
-- adjustment (a group and a reason, or a count) and "at most one source"
-- still hold. No row is rewritten.
--
-- Rules only over what this migration adds: no row written before can break them.

-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "cashCountId" UUID;

-- CreateTable
CREATE TABLE "cash_counts" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "account" "Account" NOT NULL,
    "countedAmount" INTEGER NOT NULL,
    "bookBalance" INTEGER NOT NULL,
    "variance" INTEGER NOT NULL,
    "note" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "cash_counts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_counts_clientMutationId_key" ON "cash_counts"("clientMutationId");

-- CreateIndex
CREATE INDEX "cash_counts_date_idx" ON "cash_counts"("date");

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_cashCountId_fkey" FOREIGN KEY ("cashCountId") REFERENCES "cash_counts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "cash_counts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------ Guarantees

-- The gap is the arithmetic, not a second opinion. A matching count needs no
-- reason; one that moves the books does. A void names who and why.
ALTER TABLE "cash_counts"
  ADD CONSTRAINT "cash_counts_counted_not_negative" CHECK ("countedAmount" >= 0),
  ADD CONSTRAINT "cash_counts_variance_is_the_gap" CHECK ("variance" = "countedAmount" - "bookBalance"),
  ADD CONSTRAINT "cash_counts_gap_is_explained" CHECK (
    "variance" = 0 OR ("note" IS NOT NULL AND btrim("note") <> '')
  ),
  ADD CONSTRAINT "cash_counts_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "cash_counts_void_is_explained" CHECK (
    "voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0)
  );

-- One live count of an account on a day, and one live row of a lineage.
CREATE UNIQUE INDEX "cash_counts_one_live_per_account_day"
  ON "cash_counts" ("account", "date") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "cash_counts_one_live_per_lineage"
  ON "cash_counts" ("lineageId") WHERE "voidedAt" IS NULL;

-- A count's gap is one adjustment. A reversal keeps the link and is not a
-- second posting. Every line that names a count, reversals included, is
-- indexed so the count's page can list them.
CREATE UNIQUE INDEX "ledger_entries_cash_count_is_posted_once" ON "ledger_entries" ("cashCountId")
  WHERE "kind" = 'ADJUSTMENT' AND "cashCountId" IS NOT NULL;
CREATE INDEX "ledger_entries_cashCountId_idx" ON "ledger_entries" ("cashCountId")
  WHERE "cashCountId" IS NOT NULL;

-- At most one source, now including the count. An adjustment is either a
-- manual one (a group, no count) or a count's gap (a count, no group).
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_at_most_one_source";
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_at_most_one_source" CHECK (
    (CASE WHEN "revenueId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "expenseId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "contributionId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "repaymentId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "debtId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "saleId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "payoutId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "cashCountId" IS NULL THEN 0 ELSE 1 END) <= 1
  );

ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_kind_has_its_shape";
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_kind_has_its_shape" CHECK (
    CASE "kind"
      WHEN 'REVENUE' THEN "revenueId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'EXPENSE' THEN "expenseId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'CONTRIBUTION' THEN "contributionId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'REPAYMENT' THEN "repaymentId" IS NOT NULL AND "reversesId" IS NULL
      WHEN 'LOAN' THEN "debtId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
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

-- A new count is posted for exactly its gap. A match posts nothing.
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
        SELECT -e."amount" INTO expected FROM "expenses" e WHERE e."id" = NEW."id";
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
    -- The sum can match a line that names the wrong account or day. A count's
    -- one adjustment has to be the gap itself. The field is read only for a
    -- count: another document's row has no variance column.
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
    RETURN NULL;
END;
$$;

-- A reversed count line belongs to a count that was voided, as every other
-- record's line does.
CREATE OR REPLACE FUNCTION "check_reversed_record_is_voided"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."revenueId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "revenues" WHERE "id" = NEW."revenueId" AND "voidedAt" IS NOT NULL))
       OR (NEW."expenseId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "expenses" WHERE "id" = NEW."expenseId" AND "voidedAt" IS NOT NULL))
       OR (NEW."contributionId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "contributions" WHERE "id" = NEW."contributionId" AND "voidedAt" IS NOT NULL))
       OR (NEW."repaymentId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "repayments" WHERE "id" = NEW."repaymentId" AND "voidedAt" IS NOT NULL))
       OR (NEW."debtId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "debts" WHERE "id" = NEW."debtId" AND "voidedAt" IS NOT NULL))
       OR (NEW."saleId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "motorcycle_sales" WHERE "id" = NEW."saleId" AND "voidedAt" IS NOT NULL))
       OR (NEW."payoutId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "payouts" WHERE "id" = NEW."payoutId" AND "voidedAt" IS NOT NULL))
       OR (NEW."cashCountId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "cash_counts" WHERE "id" = NEW."cashCountId" AND "voidedAt" IS NOT NULL))
    THEN
        RAISE EXCEPTION 'A record''s ledger line can only be reversed by voiding the record';
    END IF;
    RETURN NULL;
END;
$$;

-- A reversal of a count's gap names the same count.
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
               AND ((d."type" = 'SUPPLIER' AND NEW."amount" < 0)
                 OR (d."type" = 'DRIVER_LOAN' AND NEW."amount" > 0));
            IF NOT FOUND THEN
                RAISE EXCEPTION 'A repayment pays cash out on a supplier balance and brings it in on a driver advance';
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

-- The count is a fact, dated, like the other money documents.
CREATE OR REPLACE FUNCTION "earliest_recorded_fact"() RETURNS date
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
        (SELECT min("date") FROM "cash_counts"),
        (SELECT min("acquiredOn") FROM "motorcycles"),
        (SELECT min("enteredServiceOn") FROM "motorcycles"),
        (SELECT min("joinedOn") FROM "drivers"),
        (SELECT min("startsOn") FROM "assignments"),
        (SELECT min("startsOn") FROM "motorcycle_stand_downs"),
        (SELECT min("startsOn") FROM "driver_suspensions"),
        (SELECT min("day") FROM "log_entries")
    );
$$;

-- The same rules as the other money documents. The note is a fact: a
-- correction is a new count, not an edit of this one.
CREATE TRIGGER "cash_counts_are_born_live" BEFORE INSERT ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "cash_counts_correction_is_coherent" BEFORE INSERT ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "cash_counts_lineage_on_insert" BEFORE INSERT ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE CONSTRAINT TRIGGER "cash_counts_are_posted" AFTER INSERT ON "cash_counts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "cash_counts_facts_are_immutable" BEFORE UPDATE ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt');
CREATE TRIGGER "cash_counts_voided_are_frozen" BEFORE UPDATE ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "cash_counts_timestamps_are_maintained" BEFORE UPDATE ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "cash_counts_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "cash_counts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('cashCountId');
CREATE TRIGGER "cash_counts_are_not_deleted" BEFORE DELETE ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "cash_counts_refuse_truncate" BEFORE TRUNCATE ON "cash_counts"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();
CREATE TRIGGER "cash_counts_dated_from_the_activity_start" BEFORE INSERT OR UPDATE OF "date" ON "cash_counts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_fact_before_activity_start"('date');

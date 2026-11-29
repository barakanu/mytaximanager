-- An advance may be written off (ADR 2026-09-27-what-lasts-is-dated-and-one-
-- rule-says-what-a-day-owes, §3; amends 2026-09-12-advances-are-receivables).
--
-- A driver who leaves owing an advance may never bring it back. Writing it off
-- says so: the advance stops being a receivable — nothing outstanding, out of
-- the capital's net worth — and no cash moves, because the money left the box
-- when the advance was granted. Who wrote it off, when and why are on the row
-- and on the trail; reverting that change on the trail clears the three again.
--
-- The rules, in SQL as the services keep them:
--   * the three columns are set together, the reason is not blank, and only
--     a driver advance is written off;
--   * a debt is born owed — never written off from the start — and is written
--     off only while something is still owed on it;
--   * a written-off advance is not voided (revert the write-off first), takes
--     no repayment and loses none, so what was written off cannot move;
--   * the three are the only money-fact columns a manager may now change on a
--     debt besides the void trio, the due day and the description:
--     `debts_facts_are_immutable` is recreated with them among its arguments,
--     deliberately — every other fact stays frozen.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "debts" ADD COLUMN     "writeOffReason" TEXT,
ADD COLUMN     "writtenOffAt" TIMESTAMPTZ(3),
ADD COLUMN     "writtenOffById" UUID;

ALTER TABLE "debts" ADD CONSTRAINT "debts_writtenOffById_fkey" FOREIGN KEY ("writtenOffById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------------ Guarantees

ALTER TABLE "debts"
  ADD CONSTRAINT "debts_write_off_is_whole" CHECK (
    ("writtenOffAt" IS NULL) = ("writtenOffById" IS NULL)
    AND ("writtenOffAt" IS NULL) = ("writeOffReason" IS NULL)
  ),
  ADD CONSTRAINT "debts_write_off_is_explained" CHECK ("writeOffReason" IS NULL OR length(btrim("writeOffReason")) > 0),
  ADD CONSTRAINT "debts_write_off_is_an_advance" CHECK ("writtenOffAt" IS NULL OR "type" = 'DRIVER_LOAN'),
  ADD CONSTRAINT "debts_written_off_is_not_voided" CHECK ("writtenOffAt" IS NULL OR "voidedAt" IS NULL);

-- A debt is opened owed; it is written off afterwards, never from the start.
CREATE FUNCTION "reject_debt_born_written_off"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."writtenOffAt" IS NOT NULL THEN
        RAISE EXCEPTION 'A debt is written live and written off afterwards, never written off from the start';
    END IF;
    RETURN NEW;
END;
$$;

-- Written off while something is still owed on it, by the one balance rule:
-- the initial amount less the live repayments.
CREATE FUNCTION "check_debt_written_off_while_owed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    repaid BIGINT;
BEGIN
    SELECT COALESCE(SUM(r."amount"), 0) INTO repaid
      FROM "repayments" r
     WHERE r."debtId" = NEW."id" AND r."voidedAt" IS NULL;
    IF repaid >= NEW."initialAmount" THEN
        RAISE EXCEPTION 'An advance is written off only while something is still owed on it';
    END IF;
    RETURN NEW;
END;
$$;

-- What was written off does not move: no repayment lands on a written-off
-- advance, and none of its repayments is voided.
CREATE FUNCTION "reject_repayment_on_written_off_debt"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "debts" WHERE "id" = NEW."debtId" AND "writtenOffAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'A written-off advance takes no repayment and loses none; revert the write-off first';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER "debts_facts_are_immutable" ON "debts";
CREATE TRIGGER "debts_facts_are_immutable" BEFORE UPDATE ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'dueOn', 'description', 'writtenOffAt', 'writtenOffById', 'writeOffReason');

-- Named to fire before the lineage and timestamp repairs, like every refusal.
CREATE TRIGGER "debts_are_born_not_written_off" BEFORE INSERT ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "reject_debt_born_written_off"();
CREATE TRIGGER "debts_are_written_off_while_owed" BEFORE UPDATE OF "writtenOffAt" ON "debts"
  FOR EACH ROW WHEN (OLD."writtenOffAt" IS NULL AND NEW."writtenOffAt" IS NOT NULL)
  EXECUTE FUNCTION "check_debt_written_off_while_owed"();

CREATE TRIGGER "repayments_debt_not_written_off_on_insert" BEFORE INSERT ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "reject_repayment_on_written_off_debt"();
CREATE TRIGGER "repayments_debt_not_written_off_on_void" BEFORE UPDATE OF "voidedAt" ON "repayments"
  FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "reject_repayment_on_written_off_debt"();

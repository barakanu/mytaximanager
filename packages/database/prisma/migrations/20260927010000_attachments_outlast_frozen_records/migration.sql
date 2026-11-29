-- A document stays with a record the books no longer let anyone change.
--
-- The money tables and the ledger refuse a change to a voided record and a
-- posting into a closed period, but an attachment was a row like any other:
-- the transfer receipt behind a contribution the manager had closed the books
-- through could still be withdrawn, and its object deleted for good. The
-- figure stayed final; the evidence for it did not.
--
-- So an attachment on a voided record, or on a record dated in a closed
-- period, cannot be deleted. Adding one is still allowed — evidence found late
-- only grows the file. The one insert refused is onto a driver whose personal
-- data was erased: a licence photograph attached afterwards would bring back
-- what the erasure took away.
--
-- Motorcycle and driver papers are not books and are not frozen. Nothing in
-- the application deletes a record an attachment documents, so a cascade from
-- one never reaches this trigger; the test suite empties tables by TRUNCATE,
-- which fires no row trigger.

CREATE OR REPLACE FUNCTION "check_attachment_subject_frozen"() RETURNS trigger AS $$
DECLARE
    closed_through DATE;
    subject_day DATE;
    subject_voided TIMESTAMPTZ;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."driverId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "drivers" d WHERE d."id" = NEW."driverId" AND d."anonymizedAt" IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'A driver whose personal data was erased takes no new documents';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."revenueId" IS NOT NULL THEN
        SELECT r."date", r."voidedAt" INTO subject_day, subject_voided
          FROM "revenues" r WHERE r."id" = OLD."revenueId";
    ELSIF OLD."expenseId" IS NOT NULL THEN
        SELECT e."date", e."voidedAt" INTO subject_day, subject_voided
          FROM "expenses" e WHERE e."id" = OLD."expenseId";
    ELSIF OLD."contributionId" IS NOT NULL THEN
        SELECT c."date", c."voidedAt" INTO subject_day, subject_voided
          FROM "contributions" c WHERE c."id" = OLD."contributionId";
    ELSIF OLD."logEntryId" IS NOT NULL THEN
        SELECT l."day", NULL INTO subject_day, subject_voided
          FROM "log_entries" l WHERE l."id" = OLD."logEntryId";
    ELSE
        RETURN OLD;
    END IF;

    IF subject_voided IS NOT NULL THEN
        RAISE EXCEPTION 'A voided record keeps its documents';
    END IF;
    SELECT max(pc."closedThrough") INTO closed_through FROM "period_closings" pc;
    IF closed_through IS NOT NULL AND subject_day IS NOT NULL AND subject_day <= closed_through THEN
        RAISE EXCEPTION 'A record in a closed period keeps its documents';
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION "check_attachment_subject_frozen"() SET search_path = public, pg_temp;

CREATE TRIGGER "attachments_outlast_frozen_records"
    BEFORE INSERT OR DELETE ON "attachments"
    FOR EACH ROW EXECUTE FUNCTION "check_attachment_subject_frozen"();

-- The foreign transfer behind a contribution is written with it.
--
-- A contribution sent in another currency keeps the debit behind it — the
-- foreign amount and the fees — in `contribution_transfers`: part of what was
-- received, and never changed once written (`contribution_transfers_are_
-- immutable`). Nothing held it to its contribution in time, though: the
-- application role may insert, so a transfer could be added weeks later, when
-- the capital figures it explains had long been read, or to a contribution
-- already voided.
--
-- So a transfer is refused once its contribution is in the books — its
-- CONTRIBUTION line posted, which the contribution's own transaction must do
-- before it commits (`contributions_are_posted`) — and refused on a voided
-- contribution. The writers create it in the statement that creates the
-- contribution, before posting.
--
-- Rows written before are not re-judged: the rule is about the moment a
-- transfer is written, and a transfer, once written, never changes. Those it
-- would have refused on a voided contribution are listed, read-only, by:
--
--   SELECT t.id, t."contributionId", c."voidedAt"
--     FROM contribution_transfers t
--     JOIN contributions c ON c.id = t."contributionId"
--    WHERE c."voidedAt" IS NOT NULL;
--
-- A transfer added late to a live contribution leaves nothing a query can
-- tell apart from one written with it — which is why the rule is needed.

CREATE FUNCTION "check_contribution_transfer_is_written_with_it"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "contributions" c
         WHERE c."id" = NEW."contributionId" AND c."voidedAt" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'A voided contribution takes no foreign transfer';
    END IF;
    IF EXISTS (
        SELECT 1 FROM "ledger_entries" l
         WHERE l."contributionId" = NEW."contributionId" AND l."kind" = 'CONTRIBUTION'
    ) THEN
        RAISE EXCEPTION 'The foreign transfer behind a contribution is written with it, before it is posted';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "contribution_transfers_are_written_with_their_contribution"
  BEFORE INSERT ON "contribution_transfers"
  FOR EACH ROW EXECUTE FUNCTION "check_contribution_transfer_is_written_with_it"();

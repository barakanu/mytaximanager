-- Place on a connection came from a third-party database whose terms are not
-- an open-source licence. The values already stored are removed with the
-- columns. Address and device stay; they are the account's own record.

CREATE OR REPLACE FUNCTION "connection_event_scrub_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."kind" IS DISTINCT FROM OLD."kind"
       OR NEW."occurredAt" IS DISTINCT FROM OLD."occurredAt"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
        RAISE EXCEPTION 'Connection events are append-only except for scrubbing personal fields';
    END IF;
    IF (NEW."ipAddress" IS NOT NULL AND OLD."ipAddress" IS DISTINCT FROM NEW."ipAddress")
       OR (NEW."userAgent" IS NOT NULL AND OLD."userAgent" IS DISTINCT FROM NEW."userAgent")
    THEN
        RAISE EXCEPTION 'Connection event personal fields may only be cleared, not rewritten';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE "connection_events"
  DROP CONSTRAINT "connection_events_country_code_shape",
  DROP CONSTRAINT "connection_events_place_not_blank",
  DROP COLUMN "countryCode",
  DROP COLUMN "place";

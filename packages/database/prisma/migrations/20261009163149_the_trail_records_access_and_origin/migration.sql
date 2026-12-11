-- The trail gains the role held at the time, the trusted address and the
-- device. Existing rows have none of the three: a column added here is
-- nullable, and nothing already stored is rewritten. The role checks allow
-- null, so no row written before can break them.
--
-- Address and device may later be cleared, and only cleared, when a person's
-- data is erased. Every other column stays. A role that is not one this
-- application knows is refused, as an action that is not.
--
-- The action check is the previous list plus the acts this release records.
-- The trail is never rewritten: this migration refuses to run over a row
-- naming anything else, and names the rule. They are listed, read-only, by:
--
--   SELECT id, action, "entityType", "entityId", "occurredAt"
--     FROM audit_events
--    WHERE action NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
--                         'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
--                         'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
--                         'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
--                         'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED')
--    ORDER BY "occurredAt", id;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders
      FROM "audit_events"
     WHERE "action" NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
                            'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
                            'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
                            'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
                            'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED');
    IF offenders > 0 THEN
        RAISE EXCEPTION 'An audit event names an action the application knows, and % event(s) do not. List them with the query at the top of this migration; the trail is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

-- AlterTable
ALTER TABLE "audit_events" ADD COLUMN "actorRole" TEXT,
ADD COLUMN "ipAddress" TEXT,
ADD COLUMN "userAgent" TEXT;

-- AlterTable
ALTER TABLE "connection_events" ADD COLUMN "actorRole" TEXT;

ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_action_known";

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_known" CHECK ("action" IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT', 'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN', 'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED', 'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED'));

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_role_known" CHECK ("actorRole" IS NULL OR "actorRole" IN ('MANAGER', 'MANAGER_PARTNER', 'PARTNER'));

ALTER TABLE "connection_events" ADD CONSTRAINT "connection_events_role_known" CHECK ("actorRole" IS NULL OR "actorRole" IN ('MANAGER', 'MANAGER_PARTNER', 'PARTNER'));

-- Clearing the address and the device is the only update the trail accepts.
-- A new value, or any other column moving, is refused. Delete stays refused.
CREATE FUNCTION "audit_event_scrub_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (to_jsonb(NEW) - ARRAY['ipAddress', 'userAgent'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['ipAddress', 'userAgent'])
    THEN
        RAISE EXCEPTION 'Audit events are append-only'
          USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'audit_events_are_immutable';
    END IF;
    IF (NEW."ipAddress" IS NOT NULL AND OLD."ipAddress" IS DISTINCT FROM NEW."ipAddress")
       OR (NEW."userAgent" IS NOT NULL AND OLD."userAgent" IS DISTINCT FROM NEW."userAgent")
    THEN
        RAISE EXCEPTION 'Audit event address and device may only be cleared'
          USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'audit_events_scrub_only';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER "audit_events_are_immutable" ON "audit_events";

CREATE TRIGGER "audit_events_scrub_only" BEFORE UPDATE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_event_scrub_only"();

CREATE TRIGGER "audit_events_are_not_deleted" BEFORE DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Audit events are append-only');

-- The role on a connection is a fact of that moment, frozen like the kind.
CREATE OR REPLACE FUNCTION "connection_event_scrub_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."kind" IS DISTINCT FROM OLD."kind"
       OR NEW."actorRole" IS DISTINCT FROM OLD."actorRole"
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

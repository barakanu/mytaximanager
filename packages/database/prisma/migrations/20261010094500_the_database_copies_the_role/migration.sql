-- The role on an act of the trail and on a connection is the account's, read
-- by the database as the row is written: the same statement, so no writer
-- pays a round trip for it and none can leave it out. A writer that names the
-- role keeps it; the services name it when the session already holds it.
--
-- A row with no account keeps none. Rows already written are not touched:
-- the trigger runs on INSERT, and a role copied once is frozen with the rest
-- of the row (`audit_event_scrub_only`, `connection_event_scrub_only`).
--
-- The column naming the account is the trigger's argument, `actorId` on the
-- trail and `userId` on a connection, as `freeze_facts_except` names its own.

CREATE FUNCTION "copy_actor_role"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."actorRole" IS NULL THEN
        SELECT role::text INTO NEW."actorRole"
          FROM users
         WHERE id = (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "audit_events_copy_actor_role" BEFORE INSERT ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "copy_actor_role"('actorId');

CREATE TRIGGER "connection_events_copy_actor_role" BEFORE INSERT ON "connection_events"
  FOR EACH ROW EXECUTE FUNCTION "copy_actor_role"('userId');

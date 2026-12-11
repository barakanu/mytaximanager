-- A passkey is each account's choice, unless a platform operator requires one
-- of every account.
--
-- One row, id 'current', requirePasskey false. The application may read it
-- and update the flag. A trigger lets that update through only for a platform
-- operator (or the schema owner). The row is never removed.
--
-- Nothing already written is rewritten.
-- Rules only over what this migration adds: no row written before can break them.

CREATE TABLE "platform_settings" (
    "id" TEXT NOT NULL,
    "requirePasskey" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "platform_settings"
  ADD CONSTRAINT "platform_settings_singleton" CHECK ("id" = 'current');

INSERT INTO "platform_settings" ("id", "requirePasskey") VALUES ('current', false);

CREATE FUNCTION "platform_settings_are_the_operators"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."requirePasskey" IS DISTINCT FROM OLD."requirePasskey"
       AND NOT "is_platform_operator"()
       AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
    THEN
        RAISE EXCEPTION 'platform_settings_are_the_operators: only a platform operator changes whether a passkey is required'
          USING ERRCODE = '42501', CONSTRAINT = 'platform_settings_are_the_operators';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "platform_settings_are_the_operators" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "platform_settings_are_the_operators"();
CREATE TRIGGER "platform_settings_facts_are_fixed" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('requirePasskey', 'updatedAt');
CREATE TRIGGER "platform_settings_timestamps_are_maintained" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "platform_settings_are_not_deleted" BEFORE DELETE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('The platform passkey rule is one row; it is changed, never removed');
CREATE TRIGGER "platform_settings_refuse_truncate" BEFORE TRUNCATE ON "platform_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- A password the holder chose can owe a replacement without an expiry. An
-- expiry without the flag is still refused: nothing reads that expiry, so the
-- password would keep opening the books. The previous check was stricter (the
-- flag and the expiry were equal), so a database that applied it has no row
-- this one refuses. It refuses anyway, and names the rule; a person decides.
-- They are listed, read-only, by:
--
--   SELECT id
--     FROM users
--    WHERE "temporaryPasswordExpiresAt" IS NOT NULL AND NOT "mustChangePassword";

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders
      FROM "users"
     WHERE "temporaryPasswordExpiresAt" IS NOT NULL AND NOT "mustChangePassword";
    IF offenders > 0 THEN
        RAISE EXCEPTION 'An expiry without the replacement flag would be a lifetime nothing reads, and % account(s) have one. List them with the query at the top of this migration; a person decides.', offenders;
    END IF;
END;
$$;

ALTER TABLE "users" DROP CONSTRAINT "users_temporary_password_expires";

ALTER TABLE "users"
  ADD CONSTRAINT "users_temporary_password_expires"
  CHECK ("temporaryPasswordExpiresAt" IS NULL OR "mustChangePassword");

-- Second-factor rows are the holder's.
--
-- totp_credentials, webauthn_credentials, webauthn_challenges and mfa_pending
-- had no row-level security. The application role could SELECT every TOTP
-- seed with no app.user_id set, while the books stayed empty. A connection
-- that names nobody now sees no row. The holder (app.user_id) sees their own.
--
-- Reads that happen before anyone is stamped, and deletes of another account,
-- go through SECURITY DEFINER functions, the same shape as session lookup:
--   mfa_pending_by_token   the cookie's digest, before the holder is known
--   mfa_factor_flags       existence only (no secret), for the holder, a
--                          manager of a shared fleet, or a platform operator
--   platform_accounts_without_mfa
--                          the console's list, operator only
--   purge_totp_for_user / purge_webauthn_for_user
--                          password reset, erasure, lost device
--   purge_expired_mfa_state
--                          the worker, which holds no actor
--
-- users stay without fleet RLS. A sign-in has to find the row before any
-- actor exists, and the password there is a digest, not a second-factor
-- secret. Fleet lists already go through memberships, which are under RLS.
--
-- Nothing already written is rewritten.

ALTER TABLE "totp_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webauthn_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webauthn_challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mfa_pending" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "holder_only" ON "totp_credentials"
  USING ("userId" = (SELECT "current_actor"()))
  WITH CHECK ("userId" = (SELECT "current_actor"()));

CREATE POLICY "holder_only" ON "webauthn_credentials"
  USING ("userId" = (SELECT "current_actor"()))
  WITH CHECK ("userId" = (SELECT "current_actor"()));

CREATE POLICY "holder_only" ON "webauthn_challenges"
  USING ("userId" = (SELECT "current_actor"()))
  WITH CHECK ("userId" = (SELECT "current_actor"()));

CREATE POLICY "holder_only" ON "mfa_pending"
  USING ("userId" = (SELECT "current_actor"()))
  WITH CHECK ("userId" = (SELECT "current_actor"()));

CREATE FUNCTION "mfa_pending_by_token"(p_hash text)
RETURNS TABLE (
  "userId" uuid,
  "expectedPasswordHash" text,
  "expiresAt" timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p."userId", p."expectedPasswordHash", p."expiresAt"
    FROM "mfa_pending" p
   WHERE p."tokenHash" = p_hash
$$;

CREATE FUNCTION "mfa_factor_flags"(p_user_ids uuid[])
RETURNS TABLE ("userId" uuid, "hasPasskey" boolean, "hasTotp" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id,
         EXISTS (SELECT 1 FROM "webauthn_credentials" w WHERE w."userId" = u.id),
         EXISTS (
           SELECT 1 FROM "totp_credentials" t
            WHERE t."userId" = u.id AND t."verifiedAt" IS NOT NULL
         )
    FROM unnest(p_user_ids) AS u(id)
   WHERE u.id = (SELECT "current_actor"())
      OR (SELECT "is_platform_operator"())
      OR EXISTS (
           SELECT 1
             FROM "memberships" mine
             JOIN "memberships" theirs ON theirs."fleetId" = mine."fleetId"
            WHERE mine."userId" = (SELECT "current_actor"())
              AND mine."isActive"
              AND mine.role::text IN ('MANAGER', 'MANAGER_PARTNER')
              AND theirs."userId" = u.id
         )
$$;

CREATE FUNCTION "platform_accounts_without_mfa"()
RETURNS TABLE (
  id uuid,
  name text,
  username text,
  email text,
  fleets text[]
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT u.id,
         u.name,
         u.username,
         u.email,
         COALESCE(
           array_agg(f.name ORDER BY f.name) FILTER (WHERE f.id IS NOT NULL),
           ARRAY[]::text[]
         )
    FROM "users" u
    LEFT JOIN "memberships" m ON m."userId" = u.id AND m."isActive"
    LEFT JOIN "fleets" f ON f.id = m."fleetId"
   WHERE u."isActive"
     AND u."erasedAt" IS NULL
     AND EXISTS (
       SELECT 1 FROM "memberships" seat
        WHERE seat."userId" = u.id AND seat."isActive"
     )
     AND NOT EXISTS (
       SELECT 1 FROM "webauthn_credentials" w WHERE w."userId" = u.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM "totp_credentials" t
        WHERE t."userId" = u.id AND t."verifiedAt" IS NOT NULL
     )
   GROUP BY u.id
   ORDER BY u.name ASC;
END;
$$;

CREATE FUNCTION "purge_totp_for_user"(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM "totp_credentials" WHERE "userId" = p_user_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

CREATE FUNCTION "purge_webauthn_for_user"(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM "webauthn_challenges" WHERE "userId" = p_user_id;
  DELETE FROM "mfa_pending" WHERE "userId" = p_user_id;
  DELETE FROM "webauthn_credentials" WHERE "userId" = p_user_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

CREATE FUNCTION "purge_expired_mfa_state"(p_now timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  removed integer := 0;
  n integer;
BEGIN
  DELETE FROM "webauthn_challenges" WHERE "expiresAt" <= p_now;
  GET DIAGNOSTICS n = ROW_COUNT;
  removed := removed + n;
  DELETE FROM "mfa_pending" WHERE "expiresAt" <= p_now;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN removed + n;
END;
$$;

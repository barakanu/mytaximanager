-- The support desk already counts passkeys on each account. A verified TOTP
-- is the other second factor; without it here, an operator reading a TOTP-only
-- account saw "no second factor".

DROP FUNCTION IF EXISTS "platform_accounts"(text, uuid);

CREATE FUNCTION "platform_accounts"(p_search text, p_user uuid)
RETURNS TABLE (
  id uuid,
  username text,
  email text,
  name text,
  "isActive" boolean,
  "erasedAt" timestamptz,
  "mustChangePassword" boolean,
  "temporaryPasswordExpiresAt" timestamptz,
  "createdAt" timestamptz,
  "isOperator" boolean,
  passkeys integer,
  "hasTotp" boolean,
  "openSessions" integer,
  "lastSeenAt" timestamptz,
  "lastSignInAt" timestamptz,
  memberships jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  needle text := '%' || lower(trim(coalesce(p_search, ''))) || '%';
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT u.id, u.username, u.email, u.name, u."isActive", u."erasedAt",
         u."mustChangePassword", u."temporaryPasswordExpiresAt", u."createdAt",
         EXISTS (SELECT 1 FROM "platform_operators" p WHERE p."userId" = u.id),
         (SELECT count(*)::integer FROM "webauthn_credentials" w WHERE w."userId" = u.id),
         EXISTS (
           SELECT 1 FROM "totp_credentials" t
            WHERE t."userId" = u.id AND t."verifiedAt" IS NOT NULL),
         (SELECT count(*)::integer FROM "sessions" s
           WHERE s."userId" = u.id AND s."expiresAt" > now()),
         (SELECT max(s."lastSeenAt") FROM "sessions" s WHERE s."userId" = u.id),
         (SELECT max(c."occurredAt") FROM "connection_events" c
           WHERE c."userId" = u.id AND c.kind = 'SIGN_IN'),
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'fleetId', f.id, 'fleetName', f.name, 'fleetReference', f.reference,
                    'role', ms.role, 'isActive', ms."isActive")
                  ORDER BY ms."createdAt")
             FROM "memberships" ms
             JOIN "fleets" f ON f.id = ms."fleetId"
            WHERE ms."userId" = u.id
         ), '[]'::jsonb)
    FROM "users" u
   WHERE (p_user IS NOT NULL AND u.id = p_user)
      OR (p_user IS NULL AND (
            lower(coalesce(u.username, '')) LIKE needle
         OR lower(coalesce(u.email, '')) LIKE needle
         OR lower(u.name) LIKE needle))
   ORDER BY u."createdAt" DESC
   LIMIT 50;
END;
$$;

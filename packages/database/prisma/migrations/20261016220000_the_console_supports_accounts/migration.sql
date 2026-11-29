-- The operator's console supports accounts, reads the platform's state and
-- names who runs the platform.
--
-- 1. Four acts join the known audit actions: a password link sent by an
--    operator, a sign-in block lifted, and an operator named or removed.
-- 2. An operator reads and closes the sessions of any account: the console
--    signs an account out everywhere, and resets a password that must close
--    them. Everyone else keeps their own sessions and their fleet's.
-- 3. Definer functions, each refusing any actor who is not an active
--    operator: the accounts across fleets (`platform_accounts`), how many of
--    them hold a passkey (`platform_passkey_coverage`, which until now counted
--    only the accounts the operator's own fleet could see), the security trail
--    across fleets (`platform_security_events`), the platform's state
--    (`platform_status`), and naming or removing an operator
--    (`platform_grant_operator`, `platform_revoke_operator`). The application
--    still holds no write grant on `platform_operators`; the last active
--    operator cannot be removed.
--
-- Nothing already written is rewritten. The trail is never rewritten: this
-- migration refuses to run over a row naming an unknown action. List
-- offenders, read-only, by:
--
--   SELECT id, action, "entityType", "entityId", "occurredAt"
--     FROM audit_events
--    WHERE action NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
--                         'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
--                         'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
--                         'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
--                         'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
--                         'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
--                         'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
--                         'OPERATOR_GRANTED', 'OPERATOR_REVOKED')
--    ORDER BY "occurredAt", id;

-- ------------------------------------------------------------ Audit actions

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
                            'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
                            'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
                            'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
                            'OPERATOR_GRANTED', 'OPERATOR_REVOKED');
    IF offenders > 0 THEN
        RAISE EXCEPTION 'An audit event names an action the application knows, and % event(s) do not. List them with the query at the top of this migration; the trail is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_action_known";

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_known" CHECK ("action" IN (
  'CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
  'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
  'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
  'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
  'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
  'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
  'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
  'OPERATOR_GRANTED', 'OPERATOR_REVOKED'
));

-- ----------------------------------------------------------------- Sessions

ALTER POLICY "sessions_own_or_fleet" ON "sessions"
  USING (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
    OR (SELECT "is_platform_operator"())
  );

ALTER POLICY "sessions_own_or_fleet_delete" ON "sessions"
  USING (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
    OR (SELECT "is_platform_operator"())
  );

-- ------------------------------------------------------ The operator's console

-- Accounts across fleets: those matching a search on the handle, the address
-- or the name (the newest first when the search is empty), or the one account
-- named. Fifty at most.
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

-- The accounts that can sign in somewhere, and how many of them hold no
-- passkey: what requiring one would stop at the next sign-in.
CREATE FUNCTION "platform_passkey_coverage"()
RETURNS TABLE (accounts integer, "without" integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT count(*)::integer,
         count(*) FILTER (WHERE NOT EXISTS (
           SELECT 1 FROM "webauthn_credentials" w WHERE w."userId" = u.id))::integer
    FROM "users" u
   WHERE u."isActive"
     AND EXISTS (SELECT 1 FROM "memberships" m WHERE m."userId" = u.id AND m."isActive");
END;
$$;

-- The security trail across fleets, newest first: the acts named, and what an
-- account that runs or ran the platform did as the platform — outside any
-- fleet, or to a fleet's writing and payments — but not the books it keeps in
-- a fleet of its own. One page before an instant.
CREATE FUNCTION "platform_security_events"(p_actions text[], p_before timestamptz, p_limit integer)
RETURNS TABLE (
  id uuid,
  "occurredAt" timestamptz,
  action text,
  "entityType" text,
  "entityId" text,
  reason text,
  "actorId" uuid,
  "actorName" text,
  "actorRole" text,
  "fleetId" uuid,
  "fleetName" text,
  "subjectName" text,
  "ipAddress" text,
  "userAgent" text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT a.id, a."occurredAt", a.action, a."entityType", a."entityId", a.reason,
         a."actorId", actor.name, a."actorRole", a."fleetId", f.name,
         subject.name, a."ipAddress", a."userAgent"
    FROM "audit_events" a
    LEFT JOIN "users" actor ON actor.id = a."actorId"
    LEFT JOIN "fleets" f ON f.id = a."fleetId"
    LEFT JOIN "users" subject
           ON a."entityType" = 'User' AND subject.id::text = a."entityId"
   WHERE (a.action = ANY (p_actions)
          OR (a.action <> 'VIEW'
              AND a."actorId" IN (SELECT p."userId" FROM "platform_operators" p)
              AND (a."fleetId" IS NULL OR a."entityType" IN ('Fleet', 'SubscriptionPayment'))))
     AND (p_before IS NULL OR a."occurredAt" < p_before)
   ORDER BY a."occurredAt" DESC, a.id DESC
   LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END;
$$;

-- What the platform is made of right now: the database, its migrations, its
-- accounts and fleets, and when each scheduled job last ran.
CREATE FUNCTION "platform_status"()
RETURNS TABLE (
  "databaseBytes" bigint,
  "migrationsApplied" integer,
  "lastMigration" text,
  "lastMigrationAt" timestamptz,
  "migrationsUnfinished" integer,
  fleets integer,
  accounts integer,
  "activeAccounts" integer,
  "openSessions" integer,
  jobs jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT pg_database_size(current_database()),
         (SELECT count(*)::integer FROM "_prisma_migrations" m
           WHERE m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL),
         (SELECT m.migration_name FROM "_prisma_migrations" m
           WHERE m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL
           ORDER BY m.migration_name DESC LIMIT 1)::text,
         (SELECT max(m.finished_at) FROM "_prisma_migrations" m),
         (SELECT count(*)::integer FROM "_prisma_migrations" m
           WHERE m.finished_at IS NULL AND m.rolled_back_at IS NULL),
         (SELECT count(*)::integer FROM "fleets"),
         (SELECT count(*)::integer FROM "users" u WHERE u."erasedAt" IS NULL),
         (SELECT count(*)::integer FROM "users" u WHERE u."erasedAt" IS NULL AND u."isActive"),
         (SELECT count(*)::integer FROM "sessions" s WHERE s."expiresAt" > now()),
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'jobName', j."jobName", 'lastSucceededAt', j.succeeded,
                    'lastFailedAt', j.failed, 'failing', j.failing)
                  ORDER BY j."jobName")
             FROM (
               SELECT r."jobName", max(r."lastSucceededAt") AS succeeded,
                      max(r."lastFailedAt") AS failed,
                      count(*) FILTER (WHERE r."failedAttempts" > 0)::integer AS failing
                 FROM (
                   SELECT "jobName", "lastSucceededAt", "lastFailedAt", "failedAttempts"
                     FROM "platform_job_runs"
                   UNION ALL
                   SELECT "jobName", "lastSucceededAt", "lastFailedAt", "failedAttempts"
                     FROM "scheduler_runs"
                 ) r
                GROUP BY r."jobName"
             ) j
         ), '[]'::jsonb);
END;
$$;

-- Names an account an operator. Granting twice is once; an account that is
-- deactivated or erased cannot run the platform.
CREATE FUNCTION "platform_grant_operator"(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  inserted integer;
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  IF NOT EXISTS (
    SELECT 1 FROM "users" u WHERE u.id = p_user AND u."isActive" AND u."erasedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'platform_operator_is_an_active_account: only an active account runs the platform'
      USING ERRCODE = '23514', CONSTRAINT = 'platform_operator_is_an_active_account';
  END IF;
  INSERT INTO "platform_operators" ("userId") VALUES (p_user) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted > 0;
END;
$$;

-- Removes an operator, never the last active one: the console would close to
-- everybody, and only the schema owner's tool could open it again.
CREATE FUNCTION "platform_revoke_operator"(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  removed integer;
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  -- Serialises two operators removing each other at once.
  PERFORM 1 FROM "platform_operators" FOR UPDATE;
  DELETE FROM "platform_operators" p WHERE p."userId" = p_user;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF NOT EXISTS (
    SELECT 1 FROM "platform_operators" p
      JOIN "users" u ON u.id = p."userId"
     WHERE u."isActive" AND u."erasedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'platform_keeps_an_operator: the last active operator cannot be removed'
      USING ERRCODE = '23514', CONSTRAINT = 'platform_keeps_an_operator';
  END IF;
  RETURN removed > 0;
END;
$$;

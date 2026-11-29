-- Sessions and scheduler state for multi-fleet workers.
--
-- 1. Sessions: RLS so a forgotten filter cannot list every device. Lookup by
--    opaque token and the expired purge run as SECURITY DEFINER (no actor yet,
--    and platform jobs clear the fleet GUC).
-- 2. Scheduler: the worker loads every fleet's job state after clearing the
--    fleet context; a definer returns all scheduler_runs rows.

CREATE FUNCTION "session_by_token_hash"(p_hash text)
RETURNS TABLE (
  id uuid,
  "tokenHash" text,
  "userId" uuid,
  "expiresAt" timestamptz,
  "lastSeenAt" timestamptz,
  "reauthenticatedAt" timestamptz,
  "userAgent" text,
  "createdAt" timestamptz,
  "fleetId" uuid
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s."tokenHash", s."userId", s."expiresAt", s."lastSeenAt",
         s."reauthenticatedAt", s."userAgent", s."createdAt", s."fleetId"
    FROM "sessions" s
   WHERE s."tokenHash" = p_hash
$$;

CREATE FUNCTION "purge_expired_sessions"(p_now timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  deleted integer;
BEGIN
  DELETE FROM "sessions" WHERE "expiresAt" <= p_now;
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN deleted;
END;
$$;

CREATE FUNCTION "all_scheduler_run_states"()
RETURNS TABLE (
  "fleetId" uuid,
  "jobName" text,
  "lastSucceededSlotAt" timestamptz,
  "failedSlotAt" timestamptz,
  "failedAttempts" integer,
  "nextAttemptAt" timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r."fleetId", r."jobName", r."lastSucceededSlotAt", r."failedSlotAt",
         r."failedAttempts", r."nextAttemptAt"
    FROM "scheduler_runs" r
$$;

ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sessions_own_or_fleet" ON "sessions"
  FOR SELECT
  USING (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
  );

CREATE POLICY "sessions_own_insert" ON "sessions"
  FOR INSERT
  WITH CHECK ("userId" = (SELECT "current_actor"()));

CREATE POLICY "sessions_own_or_fleet_update" ON "sessions"
  FOR UPDATE
  USING (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
  )
  WITH CHECK (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
  );

CREATE POLICY "sessions_own_or_fleet_delete" ON "sessions"
  FOR DELETE
  USING (
    "userId" = (SELECT "current_actor"())
    OR ("fleetId" IS NOT NULL AND "fleetId" = (SELECT "current_fleet"()))
  );

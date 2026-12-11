-- Isolation for the SaaS catalogue tables that sit outside the books.
-- Memberships and fleets were readable by any connection under mtm_app when a
-- query forgot its filter; the books already used current_fleet(). Person-
-- scoped reads (every fleet an account belongs to) use app.user_id via
-- current_actor(). The worker lists trial/active fleets through a definer
-- function so it does not need a forged actor.

CREATE FUNCTION "current_actor"() RETURNS uuid
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE FUNCTION "schedulable_fleet_ids"() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT id FROM "fleets"
     WHERE status IN ('TRIAL', 'ACTIVE')
     ORDER BY "createdAt" ASC;
$$;

ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "memberships_own_or_fleet" ON "memberships"
  FOR SELECT
  USING (
    "fleetId" = (SELECT "current_fleet"())
    OR "userId" = (SELECT "current_actor"())
  );

CREATE POLICY "memberships_fleet_insert" ON "memberships"
  FOR INSERT
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()));

CREATE POLICY "memberships_fleet_update" ON "memberships"
  FOR UPDATE
  USING ("fleetId" = (SELECT "current_fleet"()))
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()));

ALTER TABLE "fleets" ENABLE ROW LEVEL SECURITY;

-- Self-serve signup opens a fleet before any GUC is set.
CREATE POLICY "fleets_insert" ON "fleets"
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "fleets_select" ON "fleets"
  FOR SELECT
  USING (
    id = (SELECT "current_fleet"())
    OR EXISTS (
      SELECT 1 FROM "memberships" m
       WHERE m."fleetId" = "fleets".id
         AND m."userId" = (SELECT "current_actor"())
         AND m."isActive"
    )
  );

CREATE POLICY "fleets_update" ON "fleets"
  FOR UPDATE
  USING (id = (SELECT "current_fleet"()))
  WITH CHECK (id = (SELECT "current_fleet"()));

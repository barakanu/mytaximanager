-- A manager may take back a payment declaration the operator has not looked
-- at yet. Confirming and rejecting stay an operator's; withdrawing a
-- DECLARED row becomes REJECTED under the manager's own actor.

CREATE POLICY "fleet_withdraws_declaration" ON "subscription_payments" FOR UPDATE
  USING (
    "fleetId" = (SELECT "current_fleet"())
    AND "status" = 'DECLARED'
    AND EXISTS (
      SELECT 1
        FROM "memberships" m
        JOIN "users" u ON u.id = m."userId"
       WHERE m."userId" = (SELECT "current_actor"())
         AND m."fleetId" = (SELECT "current_fleet"())
         AND m."isActive"
         AND u."isActive"
         AND m.role IN ('MANAGER', 'MANAGER_PARTNER')
    )
  )
  WITH CHECK (
    "fleetId" = (SELECT "current_fleet"())
    AND "status" = 'REJECTED'
    AND "decidedById" = (SELECT "current_actor"())
    AND "note" IS NOT NULL
  );

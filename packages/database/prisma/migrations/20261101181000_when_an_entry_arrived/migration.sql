-- The dashboard asks when the latest takings or expense was written
-- (`MAX(createdAt)`), not which day it is about. The indexes on
-- (fleetId, date) do not serve that. Row-level security adds the fleet, so
-- the leading column is fleetId.

CREATE INDEX "revenues_fleetId_createdAt_idx" ON "revenues"("fleetId", "createdAt" DESC);

CREATE INDEX "expenses_fleetId_createdAt_idx" ON "expenses"("fleetId", "createdAt" DESC);

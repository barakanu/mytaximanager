-- Indexes follow the queries that read by them (ADR 2026-09-16, "indexes that
-- serve a query"): `listActivity` reads newest `audit_events` and
-- `connection_events` by time, and again by actor when the journal is
-- narrowed to one person.
--
--   SELECT … FROM audit_events
--     WHERE ("occurredAt", id) < ($t, $id)
--     ORDER BY "occurredAt" DESC, id DESC
--   SELECT … FROM audit_events
--     WHERE "actorId" = $1 AND ("occurredAt", id) < ($t, $id)
--     ORDER BY "occurredAt" DESC, id DESC
--   SELECT … FROM connection_events
--     WHERE ("occurredAt", id) < ($t, $id)
--     ORDER BY "occurredAt" DESC, id DESC
--
-- Safe on existing books: nothing here rewrites or refuses a row.

-- CreateIndex
CREATE INDEX "audit_events_occurredAt_id_idx" ON "audit_events"("occurredAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_actorId_occurredAt_id_idx" ON "audit_events"("actorId", "occurredAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "connection_events_occurredAt_id_idx" ON "connection_events"("occurredAt" DESC, "id" DESC);

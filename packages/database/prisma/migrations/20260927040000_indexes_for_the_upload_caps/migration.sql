-- Indexes follow the queries that read by them (ADR 2026-09-16, "indexes that
-- serve a query"): two come back, one goes.
--
-- `requestUpload` counts, before it signs another upload ticket, what one
-- account has started: its tickets still outstanding and of the last day
--   SELECT count(*) FROM upload_tickets WHERE "createdById" = $1 AND "expiresAt" > $2
--   SELECT count(*) FROM upload_tickets WHERE "createdById" = $1 AND "createdAt" > $2
-- and what it attached in the last day
--   SELECT count(*) FROM attachments WHERE "uploadedById" = $1 AND "createdAt" > $2
-- The author indexes both tables once had were dropped the day before that
-- query was written, and the ADR's own rule — a query that filters by author
-- brings its index back, named beside it — was never applied.
--
-- No query filters motorcycle papers by `expiresOn`: every read is a
-- motorcycle's papers, and the alerts ask the domain which of them is current.
--
-- Safe on existing books: nothing here rewrites or refuses a row.

-- DropIndex
DROP INDEX "motorcycle_papers_expiresOn_idx";

-- CreateIndex
CREATE INDEX "attachments_uploadedById_createdAt_idx" ON "attachments"("uploadedById", "createdAt");

-- CreateIndex
CREATE INDEX "upload_tickets_createdById_createdAt_idx" ON "upload_tickets"("createdById", "createdAt");

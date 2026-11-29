-- A renewal task follows its paper (ADR 2026-09-27-what-lasts-is-dated-and-
-- one-rule-says-what-a-day-owes, §3; amends 2026-09-26-tasks-are-a-to-do-
-- list-with-recurrence).
--
-- When a motorcycle's insurance enters its warning window the worker opens a
-- task to renew it, due on the day the paper runs out. The task names the
-- paper, once: the unique index is what lets a second run of the job find the
-- task the first one opened, whatever else happened in between. Recording the
-- renewal completes it.
--
-- A task the application opened says so (`automatic`) and names no author,
-- as its creation on the trail names no actor.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "tasks" ADD COLUMN     "automatic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paperId" UUID;

CREATE UNIQUE INDEX "tasks_paperId_key" ON "tasks"("paperId");

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "motorcycle_papers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------------ Guarantees

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_automatic_has_no_author" CHECK (NOT "automatic" OR "createdById" IS NULL);

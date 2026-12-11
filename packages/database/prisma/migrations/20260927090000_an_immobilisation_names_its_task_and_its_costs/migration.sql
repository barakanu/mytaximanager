-- An immobilisation names the task that follows it and the costs paid for it
-- (ADR 2026-09-27-what-lasts-is-dated-and-one-rule-says-what-a-day-owes, §3;
-- amends 2026-09-26-tasks-are-a-to-do-list-with-recurrence).
--
-- Declaring a motorcycle off the road offers a task ("repair motorcycle 3"),
-- opened in the same transaction and linked to the stand-down, once: the
-- unique index is what lets returning it to service find the one task to mark
-- done. A repair, its parts or a service may name the stand-down it paid for;
-- the foreign key names the stand-down together with the expense's own
-- motorcycle, so a cost can only point at an immobilisation of the motorcycle
-- it is attached to, and a CHECK keeps the link to an attached repair cost.
-- The expense's column is a fact like its motorcycle: the existing trigger
-- freezes every column it does not name, this one included.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "expenses" ADD COLUMN     "standDownId" UUID;

ALTER TABLE "tasks" ADD COLUMN     "standDownId" UUID;

CREATE UNIQUE INDEX "motorcycle_stand_downs_id_motorcycleId_key" ON "motorcycle_stand_downs"("id", "motorcycleId");

CREATE UNIQUE INDEX "tasks_standDownId_key" ON "tasks"("standDownId");

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_standDownId_motorcycleId_fkey" FOREIGN KEY ("standDownId", "motorcycleId") REFERENCES "motorcycle_stand_downs"("id", "motorcycleId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_standDownId_fkey" FOREIGN KEY ("standDownId") REFERENCES "motorcycle_stand_downs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ------------------------------------------------------------------ Guarantees

-- A composite key checks nothing while one of its columns is null: without
-- this, a general cost could name any stand-down at all.
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_stand_down_is_a_repair_cost" CHECK (
    "standDownId" IS NULL
    OR ("motorcycleId" IS NOT NULL AND "category" IN ('REPAIR', 'PARTS', 'MAINTENANCE'))
  );

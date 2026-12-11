-- What lasts is declared as a dated period (ADR 2026-09-27, decision 1).
--
-- Rules only over what this migration adds: no row written before can break them.
--
-- Four tables, each a state that lasts, from a day:
--
--   motorcycle_stand_downs  a motorcycle off the road (at the garage, waiting
--                           for its papers, after an accident), open while it
--                           has no last day;
--   working_weeks           what each weekday is, DUE, DRIVER or REST, from a
--                           day: the week in force is the latest starting on
--                           or before it;
--   motorcycle_terms        a motorcycle's daily target and maintenance share,
--                           from a day;
--   driver_suspensions      a driver kept off duty over a period.
--
-- Each is master data: corrected in place with a reason on the trail, never
-- deleted (no DELETE grant, and a trigger for the owner). Two live periods of
-- one motorcycle, or of one driver, never overlap; one declared by mistake is
-- voided with its author and its reason, like a money document.
--
-- The books hold states that were a current value with no date, and they are
-- carried across here, each with a CREATE on the trail and the change it
-- replaces explained (`system:becameDated`):
--
--   - a motorcycle IN_REPAIR or GROUNDED becomes an open stand-down (REPAIR or
--     PAPERS) from the day the trail says its status last became that — in
--     the fleet's time zone — or from today where the trail says nothing, and
--     never before it was bought; it is then ACTIVE. One that has left the
--     fleet since stands down until the day it left.
--   - a SUSPENDED driver becomes an open suspension the same way, never
--     before they joined, and is then ACTIVE.
--   - every motorcycle's target and share become its first terms, from the
--     day it entered service (or was bought, if it never did).
--   - the working days become the first week, from the first day any
--     motorcycle entered service: those days DUE, the others DRIVER. A new
--     database has no working days yet; `upsert-terms` writes its first week
--     from `OPERATION`.
--
-- The next migration narrows the two statuses and drops the two columns
-- these rows now carry.

-- ------------------------------------------------------------------ Tables

CREATE TABLE "motorcycle_terms" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "dailyTarget" INTEGER NOT NULL,
    "maintenanceShare" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motorcycle_terms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "motorcycle_stand_downs" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "motorcycle_stand_downs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "driver_suspensions" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "driver_suspensions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "working_weeks" (
    "id" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "monday" TEXT NOT NULL,
    "tuesday" TEXT NOT NULL,
    "wednesday" TEXT NOT NULL,
    "thursday" TEXT NOT NULL,
    "friday" TEXT NOT NULL,
    "saturday" TEXT NOT NULL,
    "sunday" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "working_weeks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "motorcycle_terms_motorcycleId_startsOn_key" ON "motorcycle_terms"("motorcycleId", "startsOn");
CREATE INDEX "motorcycle_stand_downs_motorcycleId_startsOn_idx" ON "motorcycle_stand_downs"("motorcycleId", "startsOn");
CREATE INDEX "driver_suspensions_driverId_startsOn_idx" ON "driver_suspensions"("driverId", "startsOn");
CREATE UNIQUE INDEX "working_weeks_startsOn_key" ON "working_weeks"("startsOn");

ALTER TABLE "motorcycle_terms" ADD CONSTRAINT "motorcycle_terms_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_stand_downs" ADD CONSTRAINT "motorcycle_stand_downs_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_stand_downs" ADD CONSTRAINT "motorcycle_stand_downs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "motorcycle_stand_downs" ADD CONSTRAINT "motorcycle_stand_downs_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_suspensions" ADD CONSTRAINT "driver_suspensions_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_suspensions" ADD CONSTRAINT "driver_suspensions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "driver_suspensions" ADD CONSTRAINT "driver_suspensions_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------- Guarantees

ALTER TABLE "motorcycle_terms"
  ADD CONSTRAINT "motorcycle_terms_are_sane" CHECK (
    "dailyTarget" > 0 AND "maintenanceShare" >= 0 AND "maintenanceShare" < "dailyTarget"
  );

ALTER TABLE "motorcycle_stand_downs"
  ADD CONSTRAINT "motorcycle_stand_downs_reason_known" CHECK ("reason" IN ('REPAIR', 'MAINTENANCE', 'PAPERS', 'ACCIDENT', 'OTHER')),
  ADD CONSTRAINT "motorcycle_stand_downs_period_is_coherent" CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn"),
  ADD CONSTRAINT "motorcycle_stand_downs_notes_not_blank" CHECK ("notes" IS NULL OR length(btrim("notes")) > 0),
  -- "Other" is a reason once it says what it was, as a day short for "other" is.
  ADD CONSTRAINT "motorcycle_stand_downs_other_is_explained" CHECK ("reason" <> 'OTHER' OR "notes" IS NOT NULL),
  ADD CONSTRAINT "motorcycle_stand_downs_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "motorcycle_stand_downs_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0)),
  -- A motorcycle is off the road once at a time: its live periods never
  -- overlap. An open period runs to infinity.
  ADD CONSTRAINT "motorcycle_stand_downs_do_not_overlap"
    EXCLUDE USING gist ("motorcycleId" WITH =, daterange("startsOn", "endsOn", '[]') WITH &&)
    WHERE ("voidedAt" IS NULL);

ALTER TABLE "driver_suspensions"
  ADD CONSTRAINT "driver_suspensions_period_is_coherent" CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn"),
  ADD CONSTRAINT "driver_suspensions_notes_not_blank" CHECK ("notes" IS NULL OR length(btrim("notes")) > 0),
  ADD CONSTRAINT "driver_suspensions_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "driver_suspensions_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0)),
  ADD CONSTRAINT "driver_suspensions_do_not_overlap"
    EXCLUDE USING gist ("driverId" WITH =, daterange("startsOn", "endsOn", '[]') WITH &&)
    WHERE ("voidedAt" IS NULL);

ALTER TABLE "working_weeks"
  ADD CONSTRAINT "working_weeks_monday_known" CHECK ("monday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_tuesday_known" CHECK ("tuesday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_wednesday_known" CHECK ("wednesday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_thursday_known" CHECK ("thursday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_friday_known" CHECK ("friday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_saturday_known" CHECK ("saturday" IN ('DUE', 'DRIVER', 'REST')),
  ADD CONSTRAINT "working_weeks_sunday_known" CHECK ("sunday" IN ('DUE', 'DRIVER', 'REST'));

CREATE TRIGGER "motorcycle_terms_are_not_deleted" BEFORE DELETE ON "motorcycle_terms"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "motorcycle_terms_timestamps_are_maintained" BEFORE UPDATE ON "motorcycle_terms"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "motorcycle_terms_refuse_truncate" BEFORE TRUNCATE ON "motorcycle_terms"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "motorcycle_stand_downs_are_not_deleted" BEFORE DELETE ON "motorcycle_stand_downs"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "motorcycle_stand_downs_timestamps_are_maintained" BEFORE UPDATE ON "motorcycle_stand_downs"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "motorcycle_stand_downs_refuse_truncate" BEFORE TRUNCATE ON "motorcycle_stand_downs"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "driver_suspensions_are_not_deleted" BEFORE DELETE ON "driver_suspensions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "driver_suspensions_timestamps_are_maintained" BEFORE UPDATE ON "driver_suspensions"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "driver_suspensions_refuse_truncate" BEFORE TRUNCATE ON "driver_suspensions"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "working_weeks_are_not_deleted" BEFORE DELETE ON "working_weeks"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "working_weeks_timestamps_are_maintained" BEFORE UPDATE ON "working_weeks"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "working_weeks_refuse_truncate" BEFORE TRUNCATE ON "working_weeks"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ---------------------------------------------------------------- The books
-- Every row below is new, and says so on the trail with the reason the
-- history screen words from its catalogue. The day an instant belongs to is
-- the fleet's: the zone of the `operations` row, which a database with books
-- always has.

-- A motorcycle at the garage or grounded: an open stand-down from the day
-- its status last became that. The person who set it declared it.
WITH zone AS (
  SELECT COALESCE((SELECT o."timeZone" FROM "operations" o WHERE o."id" = 'current'), 'UTC') AS tz
),
held AS (
  SELECT m."id" AS "motorcycleId",
         CASE m."status" WHEN 'IN_REPAIR' THEN 'REPAIR' ELSE 'PAPERS' END AS "reason",
         GREATEST(
           COALESCE((e."occurredAt" AT TIME ZONE z.tz)::date, (now() AT TIME ZONE z.tz)::date),
           m."acquiredOn"
         ) AS "startsOn",
         m."leftServiceOn" AS "endsOn",
         e."actorId"
    FROM "motorcycles" m
   CROSS JOIN zone z
    LEFT JOIN LATERAL (
      SELECT a."occurredAt", a."actorId"
        FROM "audit_events" a
       WHERE a."entityType" = 'Motorcycle'
         AND a."entityId" = m."id"::text
         AND a."after"->>'status' = m."status"::text
         AND (a."before" IS NULL OR a."before"->>'status' IS DISTINCT FROM m."status"::text)
       ORDER BY a."occurredAt" DESC, a."id" DESC
       LIMIT 1
    ) e ON true
   WHERE m."status" IN ('IN_REPAIR', 'GROUNDED')
),
declared AS (
  INSERT INTO "motorcycle_stand_downs" ("id", "motorcycleId", "startsOn", "endsOn", "reason", "createdById")
  SELECT gen_random_uuid(), h."motorcycleId", h."startsOn", h."endsOn", h."reason", h."actorId"
    FROM held h
   WHERE h."endsOn" IS NULL OR h."startsOn" <= h."endsOn"
  RETURNING *
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "after")
SELECT gen_random_uuid(), 'CREATE', 'MotorcycleStandDown', d."id"::text,
       'system:becameDated', d."id"::text,
       to_jsonb(d) - 'createdAt' - 'updatedAt'
  FROM declared d;

WITH was AS (
  SELECT * FROM "motorcycles" WHERE "status" IN ('IN_REPAIR', 'GROUNDED')
),
now_active AS (
  UPDATE "motorcycles" m SET "status" = 'ACTIVE'
    FROM was w
   WHERE m."id" = w."id"
  RETURNING m.*
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "before", "after")
SELECT gen_random_uuid(), 'UPDATE', 'Motorcycle', n."id"::text,
       'system:becameDated', n."id"::text,
       to_jsonb(w) - 'createdAt' - 'updatedAt',
       to_jsonb(n) - 'createdAt' - 'updatedAt'
  FROM now_active n
  JOIN was w ON w."id" = n."id";

-- A suspended driver: an open suspension from the day they were suspended.
-- A suspension's notes are about a person, so the trail keeps only whether
-- there were any, as it does for a driver's own.
WITH zone AS (
  SELECT COALESCE((SELECT o."timeZone" FROM "operations" o WHERE o."id" = 'current'), 'UTC') AS tz
),
held AS (
  SELECT d."id" AS "driverId",
         GREATEST(
           COALESCE((e."occurredAt" AT TIME ZONE z.tz)::date, (now() AT TIME ZONE z.tz)::date),
           d."joinedOn"
         ) AS "startsOn",
         d."leftOn" AS "endsOn",
         e."actorId"
    FROM "drivers" d
   CROSS JOIN zone z
    LEFT JOIN LATERAL (
      SELECT a."occurredAt", a."actorId"
        FROM "audit_events" a
       WHERE a."entityType" = 'Driver'
         AND a."entityId" = d."id"::text
         AND a."after"->>'status' = 'SUSPENDED'
         AND (a."before" IS NULL OR a."before"->>'status' IS DISTINCT FROM 'SUSPENDED')
       ORDER BY a."occurredAt" DESC, a."id" DESC
       LIMIT 1
    ) e ON true
   WHERE d."status" = 'SUSPENDED'
),
declared AS (
  INSERT INTO "driver_suspensions" ("id", "driverId", "startsOn", "endsOn", "createdById")
  SELECT gen_random_uuid(), h."driverId", h."startsOn", h."endsOn", h."actorId"
    FROM held h
   WHERE h."endsOn" IS NULL OR h."startsOn" <= h."endsOn"
  RETURNING *
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "after")
SELECT gen_random_uuid(), 'CREATE', 'DriverSuspension', s."id"::text,
       'system:becameDated', s."id"::text,
       (to_jsonb(s) - 'createdAt' - 'updatedAt' - 'notes') || jsonb_build_object('hadNotes', s."notes" IS NOT NULL)
  FROM declared s;

WITH was AS (
  SELECT * FROM "drivers" WHERE "status" = 'SUSPENDED'
),
now_active AS (
  UPDATE "drivers" d SET "status" = 'ACTIVE'
    FROM was w
   WHERE d."id" = w."id"
  RETURNING d.*
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "before", "after")
SELECT gen_random_uuid(), 'UPDATE', 'Driver', n."id"::text,
       'system:becameDated', n."id"::text,
       jsonb_build_object(
         'id', w."id", 'hasLicence', w."hasLicence", 'status', w."status", 'joinedOn', w."joinedOn",
         'leftOn', w."leftOn", 'anonymizedAt', w."anonymizedAt",
         'hadName', w."name" <> '', 'hadPhone', coalesce(w."phone", '') <> '', 'hadNotes', coalesce(w."notes", '') <> ''
       ),
       jsonb_build_object(
         'id', n."id", 'hasLicence', n."hasLicence", 'status', n."status", 'joinedOn', n."joinedOn",
         'leftOn', n."leftOn", 'anonymizedAt', n."anonymizedAt",
         'hadName', n."name" <> '', 'hadPhone', coalesce(n."phone", '') <> '', 'hadNotes', coalesce(n."notes", '') <> ''
       )
  FROM now_active n
  JOIN was w ON w."id" = n."id";

-- Every motorcycle's first terms: what it was asked for until now.
WITH written AS (
  INSERT INTO "motorcycle_terms" ("id", "motorcycleId", "startsOn", "dailyTarget", "maintenanceShare")
  SELECT gen_random_uuid(), m."id", COALESCE(m."enteredServiceOn", m."acquiredOn"), m."dailyTarget", m."maintenanceShare"
    FROM "motorcycles" m
  RETURNING *
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "after")
SELECT gen_random_uuid(), 'CREATE', 'MotorcycleTerms', t."id"::text,
       'system:becameDated', t."id"::text,
       to_jsonb(t) - 'createdAt' - 'updatedAt'
  FROM written t;

-- The first week: the working days DUE, the others the driver's. A database
-- with no working days stored yet (a new one) gets its week from
-- `upsert-terms` instead.
WITH due AS (
  SELECT array_agg(w."weekday") AS weekdays
    FROM "operation_working_days" w
   WHERE w."operationId" = 'current'
  HAVING count(*) > 0
),
written AS (
  INSERT INTO "working_weeks" ("id", "startsOn", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
  SELECT gen_random_uuid(),
         COALESCE((SELECT min(m."enteredServiceOn") FROM "motorcycles" m), DATE '2000-01-01'),
         CASE WHEN 1 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 2 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 3 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 4 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 5 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 6 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END,
         CASE WHEN 0 = ANY(d.weekdays) THEN 'DUE' ELSE 'DRIVER' END
    FROM due d
  RETURNING *
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "after")
SELECT gen_random_uuid(), 'CREATE', 'WorkingWeek', w."id"::text,
       'system:becameDated', w."id"::text,
       to_jsonb(w) - 'createdAt' - 'updatedAt'
  FROM written w;

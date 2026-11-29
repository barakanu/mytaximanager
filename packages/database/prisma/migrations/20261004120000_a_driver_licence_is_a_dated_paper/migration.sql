-- A driver's licence is a dated paper, like a motorcycle's insurance.
--
-- `hasLicence` was a box on the roster with no expiry. A driver whose permit
-- had run out was the same hole three motorcycles rode through uninsured. The
-- papers are dated rows (`driver_papers`), judged by `paperStatus`. A driver
-- who had the box ticked keeps a licence row with no term, so the books still
-- say a licence was recorded and the screens flag the missing expiry.
--
-- Every driver still with the fleet is expected to hold a licence unless a
-- manager says otherwise (`fleet_settings.expectedDriverPaperKinds`). The
-- worker opens a renewal task for a licence entering its warning window
-- (`tasks.driverPaperId`), once per paper.
--
-- Safe on existing books: a new table, a column on the settings row, a
-- column on tasks. Drivers with the box ticked receive a licence row; the
-- box is then dropped. No money fact is rewritten.
--
-- Rules only over what this migration adds: no row written before can break them.

-- CreateTable
CREATE TABLE "driver_papers" (
    "id" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "issuedOn" DATE,
    "expiresOn" DATE,
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_papers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "driver_papers_driverId_kind_idx" ON "driver_papers"("driverId", "kind");

-- AddForeignKey
ALTER TABLE "driver_papers" ADD CONSTRAINT "driver_papers_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AlterTable
ALTER TABLE "fleet_settings" ADD COLUMN     "expectedDriverPaperKinds" TEXT[] DEFAULT ARRAY['LICENCE']::TEXT[];

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "driverPaperId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "tasks_driverPaperId_key" ON "tasks"("driverPaperId");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_driverPaperId_fkey" FOREIGN KEY ("driverPaperId") REFERENCES "driver_papers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A driver whose roster said they held a licence: keep that fact as a paper
-- with no term, so the screens flag the missing expiry rather than forget
-- the box.
WITH recorded AS (
  INSERT INTO "driver_papers" ("id", "driverId", "kind", "createdAt", "updatedAt")
  SELECT gen_random_uuid(), d."id", 'LICENCE', d."createdAt", d."updatedAt"
    FROM "drivers" d
   WHERE d."hasLicence"
  RETURNING *
)
INSERT INTO "audit_events" ("id", "action", "entityType", "entityId", "reason", "lineageId", "after")
SELECT gen_random_uuid(), 'CREATE', 'DriverPaper', p."id"::text,
       'system:becameDated', p."id"::text,
       to_jsonb(p) - 'createdAt' - 'updatedAt'
  FROM recorded p;

-- AlterTable
ALTER TABLE "drivers" DROP COLUMN "hasLicence";

-- ------------------------------------------------------------ Guarantees

ALTER TABLE "driver_papers"
  ADD CONSTRAINT "driver_papers_kind_known" CHECK ("kind" IN ('LICENCE', 'MEDICAL', 'PROFESSIONAL', 'OTHER')),
  ADD CONSTRAINT "driver_papers_label_not_blank" CHECK ("label" IS NULL OR length(btrim("label")) > 0),
  ADD CONSTRAINT "driver_papers_other_is_labelled" CHECK ("kind" <> 'OTHER' OR ("label" IS NOT NULL AND length(btrim("label")) > 0)),
  ADD CONSTRAINT "driver_papers_reference_not_blank" CHECK ("reference" IS NULL OR length(btrim("reference")) > 0),
  ADD CONSTRAINT "driver_papers_term_is_coherent" CHECK ("issuedOn" IS NULL OR "expiresOn" IS NULL OR "issuedOn" <= "expiresOn");

ALTER TABLE "fleet_settings"
  ADD CONSTRAINT "fleet_settings_expected_driver_paper_kinds_known" CHECK (
    "expectedDriverPaperKinds" IS NOT NULL
    AND "expectedDriverPaperKinds" <@ ARRAY['LICENCE', 'MEDICAL', 'PROFESSIONAL', 'OTHER']::TEXT[]
  );

CREATE TRIGGER "driver_papers_are_not_deleted" BEFORE DELETE ON "driver_papers"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "driver_papers_timestamps_are_maintained" BEFORE UPDATE ON "driver_papers"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "driver_papers_refuse_truncate" BEFORE TRUNCATE ON "driver_papers"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

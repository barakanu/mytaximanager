-- A trusted device needs a public id (forget from the list) and a stamp for
-- when a second factor last vouched for that browser (PIN unlock alone after
-- TRUSTED_DEVICE_MFA_DAYS).
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "trusted_devices"
  ADD COLUMN "id" UUID,
  ADD COLUMN "mfaSatisfiedAt" TIMESTAMPTZ(3);

UPDATE "trusted_devices"
SET
  "id" = uuidv7(),
  "mfaSatisfiedAt" = "createdAt"
WHERE "id" IS NULL;

ALTER TABLE "trusted_devices"
  ALTER COLUMN "id" SET NOT NULL,
  ALTER COLUMN "id" SET DEFAULT uuidv7(),
  ALTER COLUMN "mfaSatisfiedAt" SET NOT NULL,
  ALTER COLUMN "mfaSatisfiedAt" SET DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "trusted_devices_id_key" ON "trusted_devices"("id");

-- Every account owes a second factor. The platform switch used to leave
-- partners optional; managers and operators already owed one. Lock the row
-- on so coverage and the console match the application rule.

UPDATE "platform_settings"
SET "requireMfa" = true
WHERE id = 'current' AND "requireMfa" = false;

ALTER TABLE "platform_settings"
  ALTER COLUMN "requireMfa" SET DEFAULT true;

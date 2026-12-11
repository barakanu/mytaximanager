-- The schema draws a trusted device's id in the client, as it does every
-- other id. 20261017120000 left a database default on the column for its
-- backfill, and the two have disagreed since (`prisma migrate diff`). The
-- default goes; every row already holds its id.

ALTER TABLE "trusted_devices" ALTER COLUMN "id" DROP DEFAULT;

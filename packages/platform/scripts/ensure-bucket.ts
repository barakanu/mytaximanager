/**
 * Creates the object-storage bucket the application signs uploads into.
 *
 * The application itself never creates a bucket — a missing one shows as
 * `storage: false` in `/api/health`. Locally and in drills, somebody still has
 * to create it once per store: this script is that somebody. Idempotent: a
 * bucket that already answers HeadBucket is left alone.
 *
 *   pnpm storage:setup
 *
 * Reads the same `STORAGE_*` variables as the application (from the
 * environment, or from the checkout's `.env`). Exits 0 when there is nothing
 * to do — storage unset, or the bucket already there — so it can sit in a
 * local bootstrap without forcing every machine to run RustFS.
 */
import { CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { fileURLToPath } from "node:url";
import { isS3NotFound } from "../src/storage/objects";
import { createS3Client } from "../src/storage/s3-client";
import { settingsFromEnvironment } from "../src/storage/settings";

async function loadCheckoutEnv(): Promise<void> {
  try {
    const { config } = await import("dotenv");
    config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
  }
}

function alreadyOwned(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return (
    name === "BucketAlreadyOwnedByYou" ||
    name === "BucketAlreadyExists" ||
    (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 409
  );
}

await loadCheckoutEnv();

const settings = settingsFromEnvironment();
if (!settings) {
  console.info("· STORAGE_* unset — nothing to create");
  process.exit(0);
}

const client = createS3Client(settings.endpoint, settings);

try {
  await client.send(new HeadBucketCommand({ Bucket: settings.bucket }));
  console.info(`✔ bucket ${settings.bucket} already exists at ${settings.endpoint}`);
  process.exit(0);
} catch (error) {
  if (!isS3NotFound(error)) {
    console.error(
      `✖ cannot reach ${settings.endpoint} for bucket ${settings.bucket}:`,
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }
}

try {
  await client.send(new CreateBucketCommand({ Bucket: settings.bucket }));
  console.info(`✔ created bucket ${settings.bucket} at ${settings.endpoint}`);
} catch (error) {
  if (alreadyOwned(error)) {
    console.info(`✔ bucket ${settings.bucket} already exists at ${settings.endpoint}`);
    process.exit(0);
  }
  // A concurrent create may win the race under another name: HeadBucket decides.
  try {
    await client.send(new HeadBucketCommand({ Bucket: settings.bucket }));
    console.info(`✔ bucket ${settings.bucket} already exists at ${settings.endpoint}`);
    process.exit(0);
  } catch {
    console.error(
      `✖ could not create bucket ${settings.bucket} at ${settings.endpoint}:`,
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }
}

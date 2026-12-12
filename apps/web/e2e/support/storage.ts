import { spawnSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { resolveTool } from "../../../../scripts/lib/resolve-tool";

/**
 * The object store the photographs go to, as a spec finds it.
 *
 * Photographs go from the browser straight to the store, on the address the
 * server signs; the store is a real S3-compatible one (RustFS in development),
 * configured through the same `STORAGE_*` variables the server reads. A spec
 * that needs it fails when it is missing rather than skipping: a skipped test
 * proves nothing, and CI starts the store like any other service.
 */

/** A 1×1 PNG: tiny, and something a browser really decodes. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAMAASsJTYQAAAAASUVORK5CYII=",
  "base64",
);

/** Where the browser sends the bytes: the address the server signs. */
export const STORAGE_ENDPOINT = (
  process.env.STORAGE_PUBLIC_URL ||
  process.env.STORAGE_ENDPOINT ||
  ""
).replace(/\/$/, "");

const configured = Boolean(
  STORAGE_ENDPOINT &&
  process.env.STORAGE_BUCKET &&
  process.env.STORAGE_ACCESS_KEY &&
  process.env.STORAGE_SECRET_KEY,
);

/**
 * Whether the configured bucket answers a signed HeadBucket.
 *
 * A store that is up but has no bucket yet looks fine to a bare HEAD on the
 * endpoint, and then every photograph hangs waiting for a confirmation that
 * never comes. The application itself reports the same fact as
 * `storage: false` in `/api/health`; here it is what decides whether a
 * photograph spec can run.
 */
function bucketAnswers(): boolean {
  const bucket = process.env.STORAGE_BUCKET;
  const accessKey = process.env.STORAGE_ACCESS_KEY;
  const secretKey = process.env.STORAGE_SECRET_KEY;
  if (!bucket || !accessKey || !secretKey || !STORAGE_ENDPOINT) return false;

  const result = spawnSync(
    resolveTool("curl"),
    [
      "-sS",
      "-o",
      "/dev/null",
      "-w",
      "%{http_code}",
      "--aws-sigv4",
      `aws:amz:${process.env.STORAGE_REGION || "us-east-1"}:s3`,
      "--user",
      `${accessKey}:${secretKey}`,
      "-I",
      `${STORAGE_ENDPOINT}/${bucket}`,
    ],
    { encoding: "utf8", timeout: 5_000 },
  );
  return result.status === 0 && result.stdout.trim() === "200";
}

async function storageAnswers(): Promise<boolean> {
  try {
    await fetch(STORAGE_ENDPOINT, { method: "HEAD", signal: AbortSignal.timeout(3_000) });
    return bucketAnswers();
  } catch {
    return false;
  }
}

/** Fails the running test, saying how to fix it, when there is no store to upload to. */
export async function requireStorage(): Promise<void> {
  if (!configured) {
    throw new Error("Object storage is not configured: set STORAGE_* as .env.example does.");
  }
  if (!(await storageAnswers())) {
    throw new Error(
      `Object storage bucket at ${STORAGE_ENDPOINT}/${process.env.STORAGE_BUCKET} does not answer. ` +
        "Start it with `docker compose -f docker-compose.dev.yml up -d`, then `pnpm storage:setup`.",
    );
  }
}

/**
 * Whether the store lets this origin PUT from a browser.
 *
 * The development store's CORS list names the usual end-to-end origin. A run on
 * another port — several checkouts on one machine — would be refused by the
 * browser before the request left it, which is a fact about that machine's
 * storage configuration and not about the application. In that case the PUT is
 * relayed by the test runner to the same store, byte for byte, with the answer
 * handed back to the page; everything else stays real.
 */
export async function storageAllowsOrigin(origin: string): Promise<boolean> {
  const response = await fetch(`${STORAGE_ENDPOINT}/${process.env.STORAGE_BUCKET}/cors-probe`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "content-type",
    },
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null);
  const allowed = response?.headers.get("access-control-allow-origin");
  return allowed === origin || allowed === "*";
}

/**
 * Lets the page reach the store from `origin`, relaying its requests when the
 * store's CORS list does not name it. Installed before the page's first
 * navigation, so no request the page makes can go around it.
 */
export async function reachStorageFrom(page: Page, origin: string): Promise<void> {
  if (await storageAllowsOrigin(origin)) return;
  await page.route(`${STORAGE_ENDPOINT}/**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": origin },
    });
  });
}

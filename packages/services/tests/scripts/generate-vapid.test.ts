import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

/**
 * The command `.env.example` gives for web push keys.
 *
 * What has to hold: `pnpm --filter @mtm/services vapid` prints a pair a
 * deployment can paste into `.env`. It is run once, by hand, on the evening a
 * fleet goes live — which is exactly when nobody wants to discover that
 * `web-push` is CommonJS and has no named export to import. The script is run
 * here as a deployment runs it, rather than imported, because the import is
 * the part that broke.
 */

const run = promisify(execFile);
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("the VAPID generator", () => {
  it("prints a key pair ready for .env", async () => {
    const { stdout } = await run("pnpm", ["exec", "tsx", "scripts/generate-vapid.ts"], {
      cwd: packageRoot,
    });

    const keys = Object.fromEntries(
      [...stdout.matchAll(/^(VAPID_(?:PUBLIC|PRIVATE)_KEY)="([^"]+)"$/gm)].map((match) => [
        match[1],
        match[2],
      ]),
    );

    // Uncompressed P-256 point, and its 32-byte scalar, both base64url.
    expect(keys.VAPID_PUBLIC_KEY).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(keys.VAPID_PRIVATE_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/);
  }, 60_000);
});

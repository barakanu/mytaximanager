/**
 * The README's first run, from a fresh clone: install, migrate, seed, dev.
 *
 * The Prisma client is generated code and is not committed, and `prisma
 * migrate dev` stopped generating it in Prisma 7. `pnpm check` and CI generate
 * it before anything else, so nothing there notices when the first run cannot:
 * the seed, the next command a newcomer types, fails on a missing module. The
 * migrate script therefore generates the client itself, and this pins it.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const scripts = JSON.parse(
  readFileSync(new URL("../packages/database/package.json", import.meta.url), "utf8"),
).scripts;

describe("the first run from a fresh clone", () => {
  it("generates the Prisma client when it migrates, before anything imports it", () => {
    const steps = scripts.migrate.split("&&").map((step) => step.trim());
    assert.ok(steps.includes("prisma generate"), scripts.migrate);
    assert.ok(steps.indexOf("prisma migrate dev") < steps.indexOf("prisma generate"));
  });
});

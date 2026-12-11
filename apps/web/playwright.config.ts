import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnvironment } from "dotenv";
import { defineConfig, devices } from "@playwright/test";
import { passwordIsGuessable } from "@mtm/domain";
import { applyE2eEnvOverrides } from "../../scripts/e2e-env";
import { e2eOrigin } from "../../scripts/e2e-workers";
import { seedPasswordForSuite } from "../../scripts/fixture-seed-password";
import { endToEndWorkers } from "../../scripts/suite-workers";
import { MANAGER, MANAGING_PARTNER, PARTNER, SECOND_PARTNER } from "./e2e/support/identities";

loadEnvironment({
  path: path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.env"),
  quiet: true,
});
applyE2eEnvOverrides();
process.env.SEED_PASSWORD = seedPasswordForSuite(process.env.SEED_PASSWORD, (password) =>
  passwordIsGuessable(password, [
    MANAGER.identifier,
    MANAGING_PARTNER.identifier,
    PARTNER.identifier,
    SECOND_PARTNER.identifier,
  ]),
);

const origin = e2eOrigin(0);

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "../../scripts/e2e-global-setup.ts",
  // Files run in parallel across workers; tests in a file stay in order, so a
  // file that seeds in `beforeAll` is not racing itself. Each worker has its
  // own database and its own standalone server (`scripts/e2e-global-setup.ts`).
  fullyParallel: false,
  workers: process.env.PLAYWRIGHT_BASE_URL ? 1 : endToEndWorkers(),
  // Always, not only under CI: while CI cannot run, a local run is the only
  // verdict, and a `test.only` left in would make it a verdict on one test.
  forbidOnly: true,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? origin,
    trace: "on-first-retry",
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } }
      : {}),
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "phone",
      use: { ...devices["Pixel 7"] },
      testMatch: ["daily-entry.spec.ts", "offline-queue.spec.ts", "week.spec.ts"],
    },
  ],
});

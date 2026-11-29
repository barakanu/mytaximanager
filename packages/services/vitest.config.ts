import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";
import { servicesIntegrationWorkers } from "../../scripts/suite-workers.ts";
import { resolveTestDatabaseUrls } from "../../scripts/test-database-url.ts";

const rootEnv = fileURLToPath(new URL("../../.env", import.meta.url));
config({ path: rootEnv, quiet: true });

/**
 * The integration suite truncates every table between tests, so the database
 * is chosen by a resolver that refuses any name not ending in `_test`, never
 * by whatever `DATABASE_URL` holds: on 2026-09-20 that was the development
 * database, and a plain `pnpm check` emptied it.
 *
 * Knip also loads this file, outside Vitest, to find entry points; it connects
 * to nothing and gets a placeholder.
 */
const testDatabase = process.env.VITEST
  ? resolveTestDatabaseUrls(process.env)
  : {
      url: "postgresql://analysis:analysis@127.0.0.1:1/mytaximanager_test",
      adminUrl: "postgresql://analysis:analysis@127.0.0.1:1/mytaximanager_test",
    };

/** One count for both projects: a clone per worker, and one group of workers. */
const suiteWorkers = servicesIntegrationWorkers();

export default defineConfig({
  test: {
    ...sharedTest,
    /**
     * A cheap work factor, for this suite only.
     *
     * These tests are about what the services do with a credential, not about
     * how expensive the credential is to guess — that is proved at full
     * strength in `@mtm/platform/security`, and the digest records the factor it was
     * made with, so a cheap one and a real one are read the same way. At the
     * production factor the fixtures alone spent seven seconds hashing.
     *
     * A deployment refuses to start with this variable set (the images set
     * `MTM_REFUSE_INSECURE_PRODUCTION`), so it cannot follow a build out of here.
     */
    env: {
      MTM_ARGON2_MEMORY_KIB: "1024",
      MTM_SKIP_BREACHED_PASSWORD_CHECK: "1",
      MTM_SKIP_WEBAUTHN_ENROLLMENT: "1",
      // Several workers share one Postgres; a pool of ten each would exhaust
      // the server's slots on a developer machine that starts eight of them.
      MTM_PG_POOL_MAX: "4",
      // Vitest injects these into every worker BEFORE the first import, and
      // `tests/support/setup.ts`'s dotenv call does not override what is already set —
      // so no module can reach the development database, whatever .env says.
      DATABASE_URL: testDatabase.url,
      DATABASE_ADMIN_URL: testDatabase.adminUrl,
    },
    // Each project names its own files; none are set here.
    include: [],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          setupFiles: ["./tests/support/setup.ts", "./tests/support/reset-module-state.ts"],
          // The integration project's worker count, so the two share one group
          // (Vitest 5 refuses two projects with different maxWorkers in one).
          // A group of its own, run first, cost the integration workers their
          // databases: Vitest numbers the pool again for the next group, then
          // frees the last unit worker's id, and hands it to a second
          // integration worker — two processes on one `VITEST_POOL_ID`, so on
          // one clone (`bind-worker-database.ts`), truncating each other.
          maxWorkers: suiteWorkers,
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/**/*.test.ts"],
          setupFiles: [
            "./tests/support/bind-worker-database.ts",
            "./tests/support/setup.ts",
            "./tests/support/reset-module-state.ts",
          ],
          globalSetup: ["./tests/support/global-setup.ts"],
          // One disposable Postgres per worker (cloned in global-setup). Forks,
          // not threads: the Prisma client is a process singleton keyed on
          // DATABASE_URL.
          pool: "forks",
          maxWorkers: suiteWorkers,
          // Module state that must not carry over is reset after every test by
          // `tests/support/reset-module-state.ts`.
          isolate: false,
        },
      },
    ],
    coverage: {
      ...sharedTest.coverage,
      // The push and e-mail senders talk to services the suite stubs, so
      // measuring them would measure the stub.
      exclude: [
        ...sharedTest.coverage.exclude,
        "src/index.ts",
        "src/notifications/push.ts",
        "src/notifications/email.ts",
      ],
      // What the suite measured, rounded down. Statements and branches move by a
      // few between runs: the races it runs on purpose take different paths.
      thresholds: {
        lines: 96,
        functions: 98,
        statements: 94,
        branches: 88,
      },
    },
  },
});

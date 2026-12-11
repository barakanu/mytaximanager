import { test as base } from "@playwright/test";
import { e2eOrigin, e2eWorkerUrls } from "../../../../scripts/e2e-workers";

/**
 * The address of the server this worker talks to.
 *
 * The configuration's `use.baseURL` is one address for every worker (worker
 * 0's), so whatever opens a page outside the `baseURL` fixture — a context a
 * `beforeAll` creates by hand — asks here instead of reading the project.
 */
export function workerOrigin(parallelIndex: number): string {
  return process.env.PLAYWRIGHT_BASE_URL ?? e2eOrigin(parallelIndex);
}

/**
 * One Playwright worker talks to one standalone server and one database.
 *
 * `resetDatabase` reads `DATABASE_URL` from this process; `page.goto("/…")`
 * uses `baseURL`. Both follow `parallelIndex`, which is unique among workers
 * that run at the same time.
 *
 * Playwright reads the fixtures a function depends on from the text of its
 * first parameter, and refuses one that is not an object pattern: a fixture
 * that depends on nothing still spells it `{}`.
 */
const isolated = base.extend<object, { _workerDatabase: void }>({
  _workerDatabase: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright's fixture signature
    async ({}, provide, workerInfo) => {
      if (!process.env.PLAYWRIGHT_BASE_URL) {
        const pair = e2eWorkerUrls(process.env, workerInfo.parallelIndex);
        process.env.DATABASE_URL = pair.url;
        process.env.DATABASE_ADMIN_URL = pair.adminUrl;
      }
      await provide();
    },
    { scope: "worker", auto: true },
  ],
});

export const test = isolated.extend({
  // oxlint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  baseURL: async ({}, provide, testInfo) => {
    await provide(workerOrigin(testInfo.parallelIndex));
  },
});

export { expect } from "@playwright/test";

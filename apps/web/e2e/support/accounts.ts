import { type Browser, type Page, type TestInfo, expect } from "@playwright/test";
import { MANAGER, MANAGING_PARTNER, PARTNER, SECOND_PARTNER } from "./identities";
import { workerOrigin } from "./test";

/**
 * The placeholder accounts the seed writes, and the door they come in by.
 *
 * Elements are found by role, name attribute or test id — never by their
 * wording. The application ships in more than one language and the locale is
 * negotiated per request, so a test that typed "Adresse e-mail" would pass or
 * fail depending on the browser's `Accept-Language`.
 */

export { MANAGER, MANAGING_PARTNER, PARTNER, SECOND_PARTNER };
export const PASSWORD = process.env.SEED_PASSWORD ?? "changeme-local-only";

/** Signs in through the password form and waits to be let past the door. */
export async function signIn(page: Page, identifier: string): Promise<void> {
  await page.goto("/sign-in");
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
  // A guessable password is accepted and then stops here. The suite's
  // password is chosen so this does not happen; if it does, fail on the
  // screen itself rather than on the first control the spec looks for.
  await expect(page).not.toHaveURL(/\/change-password$/);
}

/**
 * Leaves whatever session the browser holds and signs in as someone else: a
 * signed-in browser is sent away from the door, so the cookies go first.
 */
export async function signInAs(page: Page, identifier: string): Promise<void> {
  await page.context().clearCookies();
  await signIn(page, identifier);
}

/**
 * Runs `work` in a browser of its own, signed in as `identifier`: how a
 * spec's `beforeAll` builds the data its tests read, before any of them runs
 * and whichever of them runs alone.
 */
export async function asUser(
  browser: Browser,
  testInfo: TestInfo,
  identifier: string,
  work: (page: Page) => Promise<void>,
): Promise<void> {
  // This worker's own server: a context opened by hand is given nothing the
  // `baseURL` fixture holds unless it is asked for, and the project's
  // `use.baseURL` is worker 0's address whichever worker reads it.
  const context = await browser.newContext({ baseURL: workerOrigin(testInfo.parallelIndex) });
  try {
    const page = await context.newPage();
    await signIn(page, identifier);
    await work(page);
  } finally {
    await context.close();
  }
}

import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, PASSWORD } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { openDisclosureContaining } from "./support/records";

/**
 * A partner who forgot their password gets back in without their account being
 * erased: the manager issues a temporary password, and the partner's first
 * sign-in with it reaches the change-password screen and nothing else.
 */

const OWN_PASSWORD = "a-password-of-my-own";

test.beforeAll(() => {
  resetDatabase();
});

async function signInWith(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto("/sign-in?password=1");
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
}

/**
 * Status of an API call made by the page itself.
 *
 * Not `page.request`: the session cookie is `Secure`, which the browser sends
 * to a loopback origin over plain http and Playwright's request client does
 * not — so a check made that way would see 401 whatever the session was.
 */
async function apiStatus(page: Page, path: string): Promise<number> {
  return page.evaluate(async (url) => (await fetch(url)).status, path);
}

test("a temporary password leads to choosing one's own, and nowhere else", async ({ page }) => {
  // The manager resets the partner's password from the account's own page
  // and reads it off the screen.
  await signInWith(page, MANAGER.identifier, PASSWORD);
  await expect(page).not.toHaveURL(/sign-in/);
  await page.goto("/settings/accounts");
  await page.getByTestId(`account-${PARTNER.identifier}`).locator("a").click();
  await expect(page).toHaveURL(/\/settings\/accounts\/[0-9a-f-]+$/);

  const formId = `reset-password-${PARTNER.identifier}`;
  await openDisclosureContaining(page, formId);
  // Handing out a password asks for the manager's own first; a wrong one is
  // refused on that field and hands nothing out.
  const reauth = page.getByTestId(formId).getByTestId("reauth-password");
  await reauth.fill("not-the-manager-password");
  await page.getByTestId(formId).locator('button[type="submit"]').click();
  await expect(reauth).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("temporary-password")).toHaveCount(0);
  await reauth.fill(PASSWORD);
  await page.getByTestId(formId).locator('button[type="submit"]').click();

  const shown = page.getByTestId("temporary-password");
  await expect(shown).toBeVisible();
  const temporaryPassword = (await shown.textContent())?.trim() ?? "";
  expect(temporaryPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);

  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/sign-in/);

  // The old password no longer works.
  await signInWith(page, PARTNER.identifier, PASSWORD);
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/sign-in/);

  // The temporary one opens the change-password screen.
  await signInWith(page, PARTNER.identifier, temporaryPassword);
  await expect(page).toHaveURL(/\/change-password$/);
  await expect(page.locator("[data-reason=issued]")).toBeVisible();

  // Nothing else is reachable with that session: not a page, not the landing
  // route, not the sign-in form, and not the API.
  for (const path of ["/dashboard", "/settings", "/", "/sign-in"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/change-password$/);
  }
  expect(await apiStatus(page, "/api/export/journal")).toBe(401);

  // Keeping the temporary password is refused.
  await page.getByTestId("temporary-password-input").fill(temporaryPassword);
  await page.getByTestId("new-password").fill(temporaryPassword);
  await page.getByTestId("confirm-password").fill(temporaryPassword);
  await page.getByTestId("choose-password").click();
  await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible();
  await expect(page).toHaveURL(/\/change-password$/);

  // A keyboard run is refused on the new password, and the temporary one stays.
  await page.getByTestId("temporary-password-input").fill(temporaryPassword);
  await page.getByTestId("new-password").fill("azertyuiop");
  await page.getByTestId("confirm-password").fill("azertyuiop");
  await page.getByTestId("choose-password").click();
  await expect(page.getByTestId("new-password")).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/change-password$/);

  // Choosing one's own lets them in, straight away.
  await page.getByTestId("temporary-password-input").fill(temporaryPassword);
  await page.getByTestId("new-password").fill(OWN_PASSWORD);
  await page.getByTestId("confirm-password").fill(OWN_PASSWORD);
  await page.getByTestId("choose-password").click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/change-password");
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await apiStatus(page, "/api/export/journal")).not.toBe(401);

  // And the new password is the one that works from now on.
  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/sign-in/);
  await signInWith(page, PARTNER.identifier, temporaryPassword);
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await signInWith(page, PARTNER.identifier, OWN_PASSWORD);
  await expect(page).toHaveURL(/\/dashboard$/);
});

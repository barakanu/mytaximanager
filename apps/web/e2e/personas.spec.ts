import { expect, test } from "./support/test";
import {
  MANAGER,
  MANAGING_PARTNER,
  PARTNER,
  SECOND_PARTNER,
  signIn,
  signInAs,
} from "./support/accounts";
import { resetDatabase } from "./support/database";

/**
 * The people a sale has to serve, on the production server the suite starts.
 *
 * A visitor who has not paid, the manager who just opened a fleet, a managing
 * partner who records the day, and a partner who only reads. Trial expiry and
 * suspension are proved beside the billing service, where the clock can be
 * moved; here the browser proves each door.
 */

const BUYER = {
  fleetName: "North cabs",
  name: "Nia Buyer",
  username: "nia",
  email: "nia@example.test",
  password: "correct-horse-battery-staple",
};

test.beforeAll(() => {
  resetDatabase();
});

test("a visitor is sent to the door, and signup opens a fleet they can bill", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/today");
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.goto("/signup");
  await page.locator('input[name="fleetName"]').fill(BUYER.fleetName);
  await page.locator('input[name="name"]').fill(BUYER.name);
  await page.locator('input[name="email"]').fill(BUYER.email);
  await page.locator('input[name="username"]').fill(BUYER.username);
  await page.locator('input[name="password"]').fill(BUYER.password);
  await page.locator('input[name="acceptTerms"]').check();
  await page.locator('button[type="submit"]').click();

  await expect(page).toHaveURL(/\/settings\/setup$/);
  await expect(page.getByTestId("fleet-setup")).toBeVisible();

  await page.goto("/billing");
  await expect(page).toHaveURL(/\/billing$/);
  await expect(page.getByTestId("fleet-reference")).toHaveText(/^MT-[2-9A-HJKMNP-TV-Z]{6}$/);
  await expect(page.getByText(BUYER.fleetName).first()).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.locator('input[name="identifier"]').fill(BUYER.username);
  await page.locator('input[name="password"]').fill(BUYER.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
  await page.goto("/billing");
  await expect(page.getByText(BUYER.fleetName).first()).toBeVisible();
});

test("a manager and a managing partner record; a partner is turned back", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings");
  await expect(
    page.getByTestId("settings-index").locator('a[href="/settings/accounts"]'),
  ).toBeVisible();
  await page.goto("/expenses/new");
  await expect(page).toHaveURL(/\/expenses\/new$/);

  await signInAs(page, MANAGING_PARTNER.identifier);
  await page.goto("/settings");
  await expect(
    page.getByTestId("settings-index").locator('a[href="/settings/accounts"]'),
  ).toBeVisible();
  await page.goto("/expenses/new");
  await expect(page).toHaveURL(/\/expenses\/new$/);

  for (const partner of [PARTNER, SECOND_PARTNER]) {
    await signInAs(page, partner.identifier);
    await page.goto("/settings");
    await expect(
      page.getByTestId("settings-index").locator('a[href="/settings/accounts"]'),
    ).toHaveCount(0);
    await page.goto("/settings/accounts");
    await expect(page).toHaveURL(/\/settings$/);
    await page.goto("/expenses/new");
    await expect(page).toHaveURL(/\/expenses$/);
  }
});

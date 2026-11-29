import { expect, test } from "./support/test";
import { expectNoSeriousViolations } from "./support/axe";
import { MANAGER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { PHONE, tooSmall } from "./support/touch";

/**
 * Doors the fleet-app gates did not open: the public header on a phone, the
 * commercial pages, one admin screen, and cancelling a TOTP enrollment.
 *
 * Found by test id or href, never by the sentence on the control.
 */

test.describe.configure({ timeout: 90_000 });

test.beforeAll(() => {
  resetDatabase();
});

test("a phone can open pricing and help from the public header", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  const menu = page.getByTestId("public-menu");
  await expect(menu).toBeVisible();
  await expect(page.locator('header a[href="/pricing"]')).toBeHidden();
  await menu.click();
  const sheet = page.getByTestId("public-menu-sheet");
  await expect(sheet.locator('a[href="/pricing"]')).toBeVisible();
  await expect(sheet.locator('a[href="/help"]')).toBeVisible();
  await sheet.locator('a[href="/pricing"]').click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expectNoSeriousViolations(page, "/pricing");
});

test.describe("phone", () => {
  test.use(PHONE);

  test("signup, billing, security, invite and the console hold no serious violation", async ({
    page,
  }) => {
    await page.goto("/signup");
    await expectNoSeriousViolations(page, "/signup");
    expect(await tooSmall(page), "/signup").toEqual([]);

    await signIn(page, MANAGER.identifier);
    for (const path of ["/billing", "/settings/security", "/settings/accounts/invite", "/admin"]) {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      await expectNoSeriousViolations(page, path);
      expect(await tooSmall(page), path).toEqual([]);
    }
  });
});

test("starting a TOTP enrollment can be cancelled before a code is entered", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/security");
  await page.getByTestId("add-totp").click();
  await expect(page.getByTestId("totp-enroll")).toBeVisible();
  await expect(page.getByTestId("totp-secret")).not.toBeEmpty();
  await page.getByTestId("totp-enroll-cancel").click();
  await expect(page.getByTestId("totp-enroll")).toHaveCount(0);
  await expect(page.getByTestId("add-totp")).toBeVisible();
});

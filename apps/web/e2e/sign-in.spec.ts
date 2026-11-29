import { expect, test } from "./support/test";
import { MANAGER, PASSWORD } from "./support/accounts";
import { resetDatabase } from "./support/database";

/**
 * The password form itself: what a refusal leaves behind, and what the field
 * lets a person see.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a wrong password keeps the identifier typed, and the password can be looked at", async ({
  page,
}) => {
  await page.goto("/sign-in");
  const identifier = page.locator('input[name="identifier"]');
  const password = page.locator('input[name="password"]');
  await identifier.fill(MANAGER.identifier);
  await password.fill("not-the-password");
  await page.locator('button[type="submit"]').click();

  // Refused, and said so — without wiping the form. (Inside `main`: the
  // router's own route announcer is an alert too.)
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/sign-in/);
  await expect(identifier).toHaveValue(MANAGER.identifier);
  await expect(password).toHaveValue("not-the-password");

  // Masked until asked; a toggle inside the field shows it, and says so.
  await expect(password).toHaveAttribute("type", "password");
  const toggle = page
    .locator("button[aria-pressed]")
    .filter({ has: page.locator("svg") })
    .first();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  // Only the password has to be typed again.
  await password.fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
});

test("the footer offers the source of the build it serves", async ({ page }) => {
  await page.goto("/sign-in");
  // AGPL-3.0 §13: whoever uses the service over the network can reach the code
  // it runs. Where the link points is `resolve-build-info.ts`'s to decide.
  const source = page.getByTestId("build-source");
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute("href", /^https:\/\/[^/]+\/.+/);
});

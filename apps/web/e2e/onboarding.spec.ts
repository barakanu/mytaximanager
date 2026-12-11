import { expect, test } from "./support/test";
import { MANAGER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";

/**
 * A new fleet's first visit.
 *
 * Signup lands on the getting-started checklist. An empty seed fleet's day
 * shows how far setup has come and leads there; the checklist names the
 * motorcycles and the optional cash already in the drawer.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("an empty fleet's day shows setup and leads to the checklist", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");

  const setup = page.getByTestId("setup-card");
  await expect(setup).toBeVisible();
  await expect(page.getByTestId("no-motorcycles")).toBeVisible();
  await setup.getByRole("link").click();
  await expect(page).toHaveURL(/\/settings\/setup$/);
  await expect(page.getByTestId("fleet-setup")).toBeVisible();
});

test("the checklist offers a motorcycle first, and the cash already in the drawer beyond it", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/setup");

  // The essentials an evening needs, and apart, what can wait.
  const essentials = page.getByTestId("fleet-setup");
  const extras = page.getByTestId("fleet-setup-extras");
  await expect(essentials).toBeVisible();
  await expect(essentials.locator('a[href*="/fleet/new"]')).toBeVisible();
  await expect(extras.locator('a[href*="/capital/contributions/new"]')).toBeVisible();
  // Every step a save returns from comes back here (the shell's banner may
  // name the next essential too: the lists are what is counted).
  const steps = page.locator('[data-testid="fleet-setup"], [data-testid="fleet-setup-extras"]');
  for (const href of ["/fleet/new", "/drivers/new", "/debts/new", "/capital/contributions/new"]) {
    await expect(steps.locator(`a[href^="${href}?from=setup"]`)).toHaveCount(1);
  }

  await essentials.locator('a[href*="/fleet/new"]').click();
  await expect(page).toHaveURL(/\/fleet\/new/);
});

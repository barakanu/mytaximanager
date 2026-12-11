import { expect, test } from "./support/test";
import { MANAGER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { addMotorcycle } from "./support/records";

/**
 * Field-first finish: sticky save, collapsed paper chrome on the day,
 * and a toast when a queued form succeeds.
 */

test.beforeAll(() => {
  resetDatabase();
});

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

test("today collapses paper alerts until the manager asks for detail", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, {
    number: "51",
    make: "Sanili",
    price: "500000",
    plate: "KB 5151 A",
  });

  await page.goto("/today");
  const alerts = page.getByTestId("paper-alerts");
  await expect(alerts).toBeVisible();
  // Folded: the alert is a `details`, so its links are on the page and
  // hidden — it opens before the client bundle has arrived — and the
  // motorcycle links show only once it is opened.
  await expect(alerts.getByTestId("paper-alert-link").first()).toBeHidden();
  await alerts.getByTestId("paper-alerts-toggle").click();
  await expect(alerts.getByTestId("paper-alert-link").first()).toBeVisible();
});

test("expense save sits in the sticky form actions and surfaces a toast", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses/new");
  const form = page.getByTestId("add-expense");
  await expect(form.getByTestId("form-actions")).toBeVisible();
  await expect(page.getByTestId("sync-online")).toBeAttached();
  await form.locator('input[name="amount"]').fill("2500");
  await form.locator('input[name="description"]').fill("field-first fuel");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expect(page.getByTestId("toast")).toBeVisible();
});

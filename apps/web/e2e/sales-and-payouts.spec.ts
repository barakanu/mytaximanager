import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addContribution, addMotorcycle, addPayout } from "./support/records";

/**
 * The price a sold motorcycle fetched, and money paid out to a partner — both
 * recorded on their own screens rather than as manual adjustments.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a sold motorcycle's price is recorded on its page", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  const motorcycle = await addMotorcycle(page, { number: "71", make: "Honda", price: "500000" });

  // The edit form is lazy: it renders once its disclosure is opened.
  const edit = page.getByTestId("edit-motorcycle-71");
  await edit.locator("summary").click();
  await edit.locator('select[name="status"]').selectOption("SOLD");
  await edit.getByTestId("left-service-71").fill(businessDay(-1));
  await edit.getByTestId("change-reason").fill("sold the motorcycle");
  await edit.locator('button[type="submit"]').click();

  // Sold with no price recorded yet, the page opens straight onto the form for
  // it: the second half of a sale is the half that got forgotten.
  const sale = page.getByTestId("sale");
  await expect(sale).toBeVisible();
  await expect(sale.locator("details").first()).toHaveJSProperty("open", true);
  const form = sale.getByTestId(/^sale-/);
  await form.locator('input[name="amount"]').fill("320000");
  await form.locator('button[type="submit"]').click();
  // The page answers with the sale, which is where it is corrected from.
  await expect(page.getByTestId("sale-live")).toBeVisible();

  // With its price recorded nothing is left to do on it: the motorcycle is
  // history, folded into the fleet's archive, its row saying what it fetched
  // and still opening its page.
  await page.goto("/fleet");
  const archive = page.getByTestId("fleet-archive");
  await archive.locator("summary").first().click();
  const row = archive.getByTestId("fleet-71");
  await expect(row.getByTestId("archived-sale")).toBeVisible();
  await row.getByRole("link").click();
  await expect(page).toHaveURL(motorcycle);
  await expect(page.getByTestId("sale-live")).toBeVisible();
});

test("a payout to a partner is listed and counted beside what they put in", async ({ page }) => {
  await signIn(page, MANAGER.identifier);

  // A contribution first, so the partner has a line to show the payout beside.
  await addContribution(page, { partner: PARTNER.name, amount: "400000" });
  const payout = await addPayout(page, {
    partner: PARTNER.name,
    amount: "50000",
    reference: "PAY-E2E",
  });

  await expect(payout).toContainText("PAY-E2E");
  await expect(page.getByTestId("partner-paid-out")).toBeVisible();
});

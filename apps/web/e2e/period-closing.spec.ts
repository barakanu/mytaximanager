import { expect, test } from "./support/test";
import { MANAGER, PASSWORD, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addMotorcycle } from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * Closing the books, end to end: the manager closes a period, a day inside it
 * is caught up afterwards, and the cash book posts it on the first open day
 * while saying which day it was for.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a day caught up after its period was closed posts on the first open day", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "61", make: "Honda", price: "600000" });

  const closedThrough = businessDay(-3);
  const lateDay = businessDay(-5);

  await page.goto("/closing");
  // Folded away and mounted only once opened: the preview is not computed on
  // every visit to the page.
  await page.getByTestId("closing-disclosure").locator("summary").click();
  const form = page.getByTestId("period-closing");
  await expect(form).toBeVisible();
  await form.getByTestId("closing-through").fill(closedThrough);
  // Before confirming, the form says what the closing freezes for that date.
  await expect(form.getByTestId("closing-balances")).toBeVisible();
  await expect(form.getByTestId("closing-uncounted")).toBeVisible();
  await form.getByTestId("closing-note").fill("reported to the partners");
  await form.getByTestId("closing-confirm").check();
  await form.getByTestId("reauth-password").fill(PASSWORD);
  await form.locator('button[type="submit"]').click();
  // The card now says who closed the books.
  await expect(page.getByTestId("closing-card")).toContainText(MANAGER.name);

  await page.goto(`/today?day=${lateDay}`);
  const card = page.getByTestId("motorcycle-61");
  await card.getByTestId("collect-full").click();
  // The server's own row, not the card's optimistic state — once the one-tap
  // entry's undo window has closed.
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });

  await page.goto(`/cashbook?period=custom&from=${lateDay}&to=${businessDay(0)}`);
  await expect(page.getByTestId("occurred-on").first()).toBeVisible();
});

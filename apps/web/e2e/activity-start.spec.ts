import { expect, test } from "./support/test";
import { addDays, startOfMonth, toBusinessDay } from "@mtm/domain";
import { MANAGER, PARTNER, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";

/**
 * The business's first day, set from Settings → Exploitation, and every
 * calendar stopping there: the month's statement offers no month before it,
 * and the day's screen no day before it.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("the calendars stop at the activity's first day, set from Settings", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  const today = toBusinessDay(businessDay(0));
  // The first day of last month: before today, on books that hold nothing.
  const start = startOfMonth(addDays(startOfMonth(today), -1));

  await page.goto("/settings/operation");
  const card = page.getByTestId("activity-start-card");
  await card.getByTestId("activity-starts-on").fill(start);
  await card.getByTestId("change-reason").fill("the fleet began then");
  await card.locator('button[type="submit"]').click();
  await expect(page.getByTestId("toast")).toBeVisible();

  // The statement: this month, then the first one, and nothing before it.
  await page.goto("/statement");
  await page.getByTestId("statement-previous").click();
  await expect(page).toHaveURL(new RegExp(`/statement\\?month=${start.slice(0, 7)}$`));
  await expect(page.getByTestId("statement-current")).toBeVisible();
  await expect(page.getByTestId("statement-previous")).toHaveCount(0);
  // A month asked for before it opens the first one.
  await page.goto("/statement?month=2020-01");
  await expect(page.getByTestId("statement-previous")).toHaveCount(0);
  await expect(page.getByTestId("statement-current")).toBeVisible();

  // The day: back to the first day, and no further.
  await page.goto(`/today?day=${addDays(start, 1)}`);
  await page.getByTestId("day-previous").click();
  await expect(page).toHaveURL(new RegExp(`/today\\?day=${start}$`));
  await expect(page.getByTestId("day-previous")).toHaveCount(0);
  await expect(page.getByTestId("day-previous-stop")).toBeAttached();
  // A day asked for before it opens the first day, and the calendar starts there.
  await page.goto(`/today?day=${addDays(start, -40)}`);
  await expect(page.getByTestId("day-previous")).toHaveCount(0);
  await page.getByTestId("go-to-day").locator("summary").click();
  await expect(page.locator('input[type="date"][name="day"]')).toHaveAttribute("min", start);
});

test("a motorcycle on the road before the books keeps its dates, and what it had paid back", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  const today = toBusinessDay(businessDay(0));
  // This month's first day: a move from where the test before left it.
  const start = startOfMonth(today);
  await page.goto("/settings/operation");
  const card = page.getByTestId("activity-start-card");
  await card.getByTestId("activity-starts-on").fill(start);
  await card.getByTestId("change-reason").fill("the books open then");
  await card.locator('button[type="submit"]').click();
  await expect(page.getByTestId("toast")).toBeVisible();

  // Bought and on the road months before the books: the fleet's history.
  await page.goto("/fleet/new");
  const form = page.getByTestId("add-motorcycle");
  await form.locator('input[name="number"]').fill("61");
  await form.locator('input[name="make"]').fill("Haojue");
  await form.locator('input[name="purchasePrice"]').fill("450000");
  await expect(form.locator('input[name="acquiredOn"]')).not.toHaveAttribute("min", /.+/);
  await form.locator('input[name="acquiredOn"]').fill(addDays(start, -200));
  // On the road within the books, it has nothing to bring.
  await form.locator('input[name="enteredServiceOn"]').fill(today);
  await expect(form.getByTestId("recovered-before-books")).toHaveCount(0);
  await form.locator('input[name="enteredServiceOn"]').fill(addDays(start, -190));
  await form.getByTestId("recovered-before-books").fill("200000");
  // Its owner's money bought it: their contribution in kind.
  await form.getByTestId("contributed-by").selectOption({ label: PARTNER.name });
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/fleet\/[0-9a-f-]+$/);
  await expect(page.getByTestId("motorcycle-facts")).toContainText(/200\s?000/);
  await expect(page.getByTestId("motorcycle-facts")).toContainText(PARTNER.name);

  await page.goto("/capital");
  await expect(page.getByTestId("partner-in-kind")).toContainText(/450\s?000/);
});

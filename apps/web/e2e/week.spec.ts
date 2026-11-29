import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { figurePattern } from "./support/money";
import { addMotorcycle, collectFullDay } from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, tooSmall } from "./support/touch";

/**
 * The week the manager reports, and the month the partners are sent: the day
 * recorded before the tests shows in the grid, leaves as a message, and both
 * screens read on a phone with nothing too small to tap.
 */

test.describe.configure({ timeout: 90_000 });

/**
 * The full day's amount, as the day's own record states it. Read off the
 * screen rather than assumed: another spec may have changed the fleet's
 * default target, and a reset of the books keeps it.
 */
let fullDay: RegExp;

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    await addMotorcycle(page, { number: "1", make: "EZE", price: "590000" });
    const card = await collectFullDay(page, "1");
    await card.locator('a[href^="/revenues/"]').click();
    await expect(page).toHaveURL(/\/revenues\/[0-9a-f-]+$/);
    fullDay = figurePattern(await page.getByTestId("record-amount").innerText());
  });
});

test("the week shows the day recorded, and copies the report as text", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, MANAGER.identifier);

  await page.goto("/week");
  const grid = page.getByTestId("week-grid");
  await expect(grid).toBeVisible();
  // The figure is a link to the day's record; the week's total carries it.
  const recorded = grid.getByTestId("week-row-1").locator('a[href^="/revenues/"]');
  await expect(recorded).toHaveCount(1);
  await expect(recorded).toContainText(fullDay);
  await expect(page.getByTestId("week-takings")).toContainText(fullDay);

  // The report, on the clipboard: one line per motorcycle, then the figures.
  const copy = page.getByTestId("copy-week");
  await copy.click();
  await expect(copy).toHaveAttribute("data-state", "copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(fullDay);
  expect(text.split("\n").length).toBeGreaterThanOrEqual(5);
  // And it says so for a while, then goes back to offering the copy.
  await expect(copy).toHaveAttribute("data-state", "idle", { timeout: 5_000 });

  // A week ahead of the calendar is not on offer; the previous one is.
  await expect(page.getByTestId("week-next")).toHaveCount(0);
  // The week's dates are written between the arrows that step through them.
  const period = page.getByTestId("week-period");
  await expect(period).toBeVisible();
  const thisWeek = await period.innerText();
  await page.getByTestId("week-previous").click();
  await expect(page).toHaveURL(/\/week\?start=\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByTestId("week-current")).toBeVisible();
  await expect(period).not.toHaveText(thisWeek);
});

test("the month's statement carries the same day, and copies as text", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, MANAGER.identifier);

  await page.goto("/statement");
  await expect(page.getByTestId("statement-month")).toBeVisible();
  await expect(page.getByTestId("statement-takings")).toContainText(fullDay);
  // A table on a wide screen, a card per row on a phone: one row either way.
  await expect(page.getByTestId("data-row").filter({ visible: true })).toHaveCount(1);
  await expect(page.getByTestId("print-statement")).toBeVisible();

  const copy = page.getByTestId("copy-statement");
  await copy.click();
  await expect(copy).toHaveAttribute("data-state", "copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(fullDay);

  // The month ahead is not on offer; last month is, and comes back here.
  await expect(page.getByTestId("statement-next")).toHaveCount(0);
  await page.getByTestId("statement-previous").click();
  await expect(page).toHaveURL(/\/statement\?month=\d{4}-\d{2}$/);
  await page.getByTestId("statement-current").click();
  await expect(page).toHaveURL(/\/statement$/);
});

test("a partner reads the week and the statement, and is offered no entry", async ({ page }) => {
  await signIn(page, PARTNER.identifier);

  await page.goto("/week");
  const grid = page.getByTestId("week-grid");
  await expect(grid).toBeVisible();
  // In whichever of the table and the cards the screen's width shows.
  await expect(
    grid.locator('a[href^="/revenues/"]').filter({ visible: true }).first(),
  ).toBeVisible();
  // No cell offers to record a day; the table's column heads still open each
  // day, to read.
  await expect(grid.locator('tbody a[href^="/today"]')).toHaveCount(0);
  await expect(
    grid.locator('thead a[href^="/today?day="]').filter({ visible: true }).first(),
  ).toBeVisible();

  await page.goto("/statement");
  await expect(page.getByTestId("statement-takings")).toContainText(fullDay);
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the week and the statement have no small targets", async ({ page }) => {
    await signIn(page, MANAGER.identifier);

    await page.goto("/week");
    // The phone's grid, a line per motorcycle, not the desk's table.
    await expect(page.getByTestId("week-card-1")).toBeVisible();
    await expect(page.getByTestId("week-row-1")).toBeHidden();
    // Every folded explanation opened, so its summary is measured too.
    await openEverything(page);
    expect(await tooSmall(page), "/week").toEqual([]);

    await page.goto("/statement");
    await expect(page.getByTestId("statement-takings")).toBeVisible();
    await openEverything(page);
    expect(await tooSmall(page), "/statement").toEqual([]);
  });

  test("the week's sum is one column of figures", async ({ page }) => {
    await signIn(page, MANAGER.identifier);
    await page.goto("/week");
    // Takings, expenses and result, each line's amount at the same right edge:
    // a column a reader adds down, as a cash book does. As tiles, the result
    // stood a line lower than the expenses it is read against.
    const amountEdge = (line: string) =>
      page
        .getByTestId(line)
        .locator("td")
        .first()
        .evaluate((cell) => Math.round(cell.getBoundingClientRect().right));
    await expect(page.getByTestId("week-net")).toBeVisible();
    const edges = await Promise.all(
      ["week-takings", "week-expenses", "week-net"].map((line) => amountEdge(line)),
    );
    expect(new Set(edges).size).toBe(1);
  });
});

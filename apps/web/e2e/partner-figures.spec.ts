import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { lastWorkingDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { figurePattern, money } from "./support/money";
import { addExpense, addMotorcycle } from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE } from "./support/touch";

/**
 * What a partner reads is what the manager recorded, to the franc.
 *
 * The daily-entry suite proves the partner can open the screens; this one
 * proves the numbers on them. The manager records one short day and one repair
 * on a motorcycle, before the tests, and the partner then finds the figures
 * those two entries add up to on the dashboard, the performance screen and
 * the profitability screen. Amounts are chosen so that each expected string
 * appears for one reason only, and every string is built with the function
 * the pages render with, so the check is on the arithmetic rather than on one
 * ICU spelling.
 */

const TAKINGS = 4_700;
const REPAIR = 1_300;
const PRICE = 590_000;

/** The four figures a partner opens the dashboard for, in the order they sit. */
const HEADLINE_TILES = [
  "dashboard-cash",
  "dashboard-revenue",
  "dashboard-expenses",
  "dashboard-result",
] as const;

/**
 * The last working day before today, where the fleet is: a day a full day's
 * takings are actually due, inside the quarter the report screens open on.
 */
const DAY = lastWorkingDay();

/** The manager records one short day and one repair, on the day above. */
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    await addMotorcycle(page, { number: "7", make: "Haojue", price: String(PRICE) });

    await page.goto(`/today?day=${DAY}`);
    const card = page.getByTestId("motorcycle-7");
    await card.getByTestId("record-other").click();
    await card.getByTestId("amount").fill(String(TAKINGS));
    await card.getByTestId("reason").selectOption("RAIN");
    await card.getByTestId("save").click();
    // The server's row, not the card's optimistic state.
    await expect(card.getByTestId("open-record")).toHaveCount(1);

    await addExpense(page, {
      date: DAY,
      amount: String(REPAIR),
      category: "REPAIR",
      motorcycleOption: 1,
      description: "Brake cable, moto 7",
    });
  });
});

test("the manager finds the short day and the repair where they were recorded", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto(`/today?day=${DAY}`);
  const card = page.getByTestId("motorcycle-7");
  await expect(card.getByTestId("open-record")).toHaveCount(1);
  await expect(card).toContainText(figurePattern(String(TAKINGS)));

  // The list for that day, by name: it opens on the month under way, and on
  // the first of the month the day above belongs to the month before.
  await page.goto(`/expenses?from=${DAY}&to=${DAY}`);
  await expect(page.getByTestId("expense-list").getByText("Brake cable, moto 7")).toBeVisible();
});

test("the partner's dashboard holds the cash those two entries leave", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await expect(page).toHaveURL(/dashboard/);

  // The cash, exact, drawn large; then what the period earned, spent and
  // kept, exact, as the lines of a sum — the expense written as what it takes
  // off.
  await expect(page.getByTestId("dashboard-cash")).toContainText(money(TAKINGS - REPAIR));
  await expect(page.getByTestId("dashboard-revenue")).toContainText(figurePattern(String(TAKINGS)));
  await expect(page.getByTestId("dashboard-expenses")).toContainText(figurePattern(String(REPAIR)));
  // Taken off with the minus sign, never a hyphen.
  await expect(page.getByTestId("dashboard-expenses")).toContainText("\u2212");
  await expect(page.getByTestId("dashboard-result")).toContainText(
    figurePattern(String(TAKINGS - REPAIR)),
  );

  // The adjusted rate is a percentage, explained, with the way to its detail.
  const rate = page.getByTestId("dashboard-adjusted-rate");
  await expect(rate).toContainText("%");
  await expect(rate.getByRole("link")).toHaveAttribute("href", /^\/performance/);

  // And how recent the books are.
  await expect(page.getByTestId("last-entry")).not.toBeEmpty();
});

test("the partner reads their own position in the capital, before the fleet's figures", async ({
  page,
}) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/capital");
  await expect(page.getByTestId("my-position")).toBeVisible();
  await expect(page.getByTestId("return-amounts")).toBeVisible();
  // A partner opens this screen for their own position: it is the first card,
  // and the fleet's return comes after it.
  const positionFirst = await page.evaluate(() => {
    const position = document.querySelector('[data-testid="my-position"]');
    const fleet = document.querySelector('[data-testid="return-amounts"]');
    return Boolean(
      position &&
      fleet &&
      position.compareDocumentPosition(fleet) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(positionFirst).toBe(true);
});

test("the partner's performance screen shows the takings against the target", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/performance");

  // The fleet's takings for the period, exact, and the rate they make.
  await expect(page.getByTestId("performance-actual")).toContainText(
    figurePattern(String(TAKINGS)),
  );
  await expect(page.getByTestId("performance-adjusted-rate")).toContainText("%");
  // One short day against a quarter of targets: a shortfall, never a minus sign.
  await expect(page.getByTestId("performance-shortfall")).not.toContainText(/[-\u2212]/);
});

test("the partner's profitability screen adds the takings and the repair up", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/profitability");

  // On a desk the row is wide enough for every figure, exact: what it cost to
  // launch, what it brought in and cost to run, what that paid back, and
  // what is left.
  const row = page.getByTestId("profitability-7");
  for (const figure of [PRICE, TAKINGS, REPAIR, TAKINGS - REPAIR, PRICE - (TAKINGS - REPAIR)]) {
    await expect(row.getByText(figurePattern(String(figure))).first()).toBeVisible();
  }
});

test.describe("on a phone", () => {
  test.use(PHONE);

  /** Where the screen stops being readable without scrolling: the bottom bar's top edge. */
  async function foldAt(page: Page): Promise<number> {
    const bar = page.locator("nav").filter({ has: page.getByTestId("nav-menu") });
    const box = await bar.boundingBox();
    return box?.y ?? page.viewportSize()!.height;
  }

  test("the cash and the period's sum are on screen before any scrolling", async ({ page }) => {
    await signIn(page, PARTNER.identifier);
    await expect(page).toHaveURL(/dashboard/);
    await expect(page.getByTestId("dashboard-result")).toBeVisible();

    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const fold = await foldAt(page);
    for (const id of HEADLINE_TILES) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box!.y, id).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, id).toBeLessThanOrEqual(fold);
    }

    // A phone keeps what was paid back and what is left, exact, and leaves
    // the launch's own sum to a desk.
    await page.goto("/profitability");
    const row = page.getByTestId("profitability-7");
    await expect(
      row.getByText(figurePattern(String(PRICE - (TAKINGS - REPAIR)))).first(),
    ).toBeVisible();
    await expect(row.getByText(figurePattern(String(PRICE))).first()).toBeHidden();
  });
});

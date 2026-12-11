import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import {
  addContribution,
  addDebt,
  addDriver,
  addExpense,
  addMotorcycle,
  addPayout,
  collectFullDay,
  repayDebt,
  sellMotorcycle,
} from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, openPopovers, tooSmall } from "./support/touch";

/**
 * Everything a thumb aims at on the fleet, the drivers, the navigation, the
 * screens that list records and the records' own pages — and on the door, the
 * settings and the offline page — is at least 44px tall, on a phone.
 *
 * Measured with something on the screen: a link that only a sold motorcycle, a
 * recorded day or a repaid debt brings out is a link an empty fixture never
 * sees. That something is recorded before the tests, so each of them measures
 * the same screens whichever runs, and alone.
 */

test.describe.configure({ timeout: 90_000 });
test.use(PHONE);

/** The pages recorded before the tests: a working and a sold motorcycle, and a driver. */
const pages = { working: "", sold: "", driver: "" };

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    pages.working = await addMotorcycle(page, { number: "31", make: "Haojue", price: "450000" });
    pages.sold = await addMotorcycle(page, { number: "32", make: "Honda", price: "500000" });
    await sellMotorcycle(page, "32");
    // Riding motorcycle 31: a day with nobody on duty is a loss rather than a
    // day to record, and the dashboard and the closing need days to record.
    pages.driver = await addDriver(page, {
      name: "Chien-Shiung Wu",
      phone: "+1 555 555 0199",
      joinedOn: "2026-01-10",
      motorcycle: "31",
    });

    // Something on every screen: a day's takings, a debt with a repayment, an
    // expense, a contribution and a payout.
    await collectFullDay(page, "31");

    const debt = await addDebt(page, {
      type: "SUPPLIER",
      counterparty: "Garage Torricelli",
      amount: "50000",
      contractedOn: "2026-06-01",
    });
    await repayDebt(page, debt, "10000");

    await addExpense(page, { amount: "7500", description: "Chain, moto 31" });
    await addContribution(page, { partner: PARTNER.name, amount: "400000" });
    await addPayout(page, { partner: PARTNER.name, amount: "50000" });
  });
});

test("the fleet and the drivers screens, opened out, have no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // The lists, the pages that add to them, and one page of each kind: a
  // working motorcycle with its handover form, a sold one with its sale and
  // the void of it, a driver with their documents and their erasure.
  for (const path of [
    "/fleet",
    "/drivers",
    "/fleet/new",
    "/drivers/new",
    pages.working,
    pages.sold,
    pages.driver,
  ]) {
    await page.goto(path);
    await openEverything(page);
    if (path === pages.sold) await expect(page.getByTestId("sale-live")).toBeVisible();
    expect(await tooSmall(page), path).toEqual([]);
  }
});

test("the screens that list records, and the records' own pages, have no small targets", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  for (const path of [
    "/today",
    "/dashboard",
    "/debts",
    "/debts/new",
    "/expenses",
    "/expenses/new",
    "/capital",
    "/capital/contributions/new",
    "/capital/payouts/new",
    "/cashbook",
  ] as const) {
    await page.goto(path);
    await openEverything(page);
    // The dashboard's days still to record, which a fleet in service since
    // January has plenty of, are links too.
    if (path === "/dashboard") {
      await expect(page.getByTestId("attention-days")).toBeVisible();
    }
    expect(await tooSmall(page), path).toEqual([]);
    expect(await openPopovers(page), `${path} (popovers)`).toEqual([]);
  }

  // A record's own page, reached the way a thumb reaches it: the debt from its
  // card, the repayment from the debt, the day's takings from the day.
  await page.goto("/debts");
  await page.locator('[data-testid^="debt-"] a[href^="/debts/"]').first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.locator('a[href^="/repayments/"]')).toBeVisible();
  expect(await tooSmall(page), "a debt").toEqual([]);

  await page.locator('a[href^="/repayments/"]').click();
  await expect(page).toHaveURL(/\/repayments\/[0-9a-f-]+$/);
  await expect(page.getByRole("main").locator('a[href^="/debts/"]')).toBeVisible();
  expect(await tooSmall(page), "a repayment").toEqual([]);

  await page.goto("/today");
  await page.getByTestId("motorcycle-31").locator('a[href^="/revenues/"]').click();
  await expect(page).toHaveURL(/\/revenues\/[0-9a-f-]+$/);
  await openEverything(page);
  expect(await tooSmall(page), "a day's takings").toEqual([]);
});

test("the days a closing would leave incomplete are links a thumb can hit", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // The books start with their first movement, and the days a closing would
  // leave incomplete are counted from there: one dated well back, on a
  // Monday, puts months of working days with nothing recorded before the
  // closing's date — for motorcycle 31, in service since January.
  await addExpense(page, { amount: "12000", description: "Tyres, moto 31", date: "2026-06-01" });

  await page.goto("/closing");
  await page.getByTestId("closing-disclosure").locator("summary").click();
  const form = page.getByTestId("period-closing");
  await expect(form).toBeVisible();
  await form.getByTestId("closing-through").fill(businessDay(-7));
  await expect(form.getByTestId("closing-balances")).toBeVisible();
  await expect(form.locator('a[href^="/today?day="]').first()).toBeVisible();
  expect(await tooSmall(page, '[data-testid="period-closing"]')).toEqual([]);
});

test("no screen runs past a phone's edge, a past day's included", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // A past day carries the way back to today beside its navigator and the
  // copy row: once one line too wide for the screen.
  for (const path of [
    "/today",
    `/today?day=${businessDay(-2)}`,
    "/week",
    "/dashboard",
    "/fleet",
    "/drivers",
    pages.working,
    pages.driver,
    "/profitability",
  ]) {
    await page.goto(path);
    const width = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      screen: document.documentElement.clientWidth,
    }));
    expect(width.page, path).toBeLessThanOrEqual(width.screen);
  }
});

test("the day as a partner reads it has no small targets", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-31").locator('a[href^="/revenues/"]')).toBeVisible();
  expect(await tooSmall(page)).toEqual([]);
});

test("the sign-in screen and the offline page have no small targets", async ({ page }) => {
  // Signed out: a session is sent away from the door.
  await page.goto("/sign-in");
  await expect(page.locator('input[name="password"]')).toBeVisible();
  expect(await tooSmall(page), "/sign-in").toEqual([]);

  await page.goto("/offline");
  await expect(page.getByTestId("offline-open-today")).toBeVisible();
  expect(await tooSmall(page), "/offline").toEqual([]);
});

test("the settings, opened out, have no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  for (const path of ["/settings", "/settings/profile", "/settings/security"] as const) {
    await page.goto(path);
    await openEverything(page);
    expect(await tooSmall(page), path).toEqual([]);
  }

  await page.goto("/settings/accounts");
  expect(await tooSmall(page), "/settings/accounts").toEqual([]);
  await page.goto("/settings/activity");
  expect(await tooSmall(page), "/settings/activity").toEqual([]);
  await page.goto("/settings/accounts/new");
  expect(await tooSmall(page), "/settings/accounts/new").toEqual([]);

  // Another account's page, where the controls are; the second step of
  // deactivating it is a form of its own. A row of the list, not the "open
  // an account" button above it — and not the reader's own row, which leads
  // to their profile.
  await page.goto("/settings/accounts");
  await page.getByTestId("accounts").locator('a[href^="/settings/accounts/"]').first().click();
  await expect(page).toHaveURL(/\/settings\/accounts\/[0-9a-f-]+$/);
  await openEverything(page);
  await page.getByTestId("ask-deactivate").click();
  await expect(page.locator('[data-testid^="deactivate-"] button[type="submit"]')).toBeVisible();
  expect(await tooSmall(page), "an account").toEqual([]);

  await page.goto("/closing");
  // Closing is lazy: open it first so the form mounts and its preview can load
  // before openEverything walks the rest of the page.
  await page.getByTestId("closing-disclosure").locator("summary").click();
  await expect(page.getByTestId("period-closing")).toBeVisible();
  await expect(page.getByTestId("closing-balances")).toBeVisible();
  await openEverything(page);
  expect(await tooSmall(page), "/closing").toEqual([]);

  await page.goto("/settings/operation");
  await openEverything(page);
  expect(await tooSmall(page), "/settings/operation").toEqual([]);
});

test("the navigation menu has no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/fleet");
  await page.getByTestId("nav-menu").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await tooSmall(page)).toEqual([]);
});

test("the reports and the cash book's own pages have no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // With the day, the debt, the expense and the contribution recorded before
  // the tests, every report has rows, bars and a detail to open.
  for (const path of [
    "/dashboard",
    "/performance",
    "/profitability",
    "/cashbook",
    "/cashbook/transfers/new",
    "/cashbook/adjustments/new",
    "/cashbook/counts/new",
  ]) {
    await page.goto(path);
    await openEverything(page);
    const offenders = [...(await tooSmall(page)), ...(await openPopovers(page))];
    expect(offenders, path).toEqual([]);
  }
});

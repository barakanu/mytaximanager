import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn, signInAs } from "./support/accounts";
import { expectNoSeriousViolations } from "./support/axe";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";
import { addExpense, addMotorcycle, collectFullDay } from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * The journeys the second redesign pass shortened or made visible, walked end
 * to end on a phone: a correction that says what it replaced on both pages
 * and in the lists; the cash book's transfer and adjustment reached from its
 * header on pages of their own; an expense one tap from its receipt; Enter
 * saving a partial amount; the day restating its date when it is not today;
 * and a partner's capital opening on their own figure. Each journey records
 * what it walks through.
 */

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

test.beforeAll(() => {
  resetDatabase();
});

test("a corrected day's takings say what they replaced, and the original says what replaced it", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "91", make: "Haojue", price: "500000" });
  const card = await collectFullDay(page, "91");
  await card.locator('a[href^="/revenues/"]').click();
  await expect(page).toHaveURL(/\/revenues\/[0-9a-f-]+$/);
  const originalUrl = page.url();

  const correct = page.getByTestId("correct-revenue");
  await correct.locator("summary").click();
  // The comment is the first thing a correction asks for, so it is where the
  // caret lands.
  await expect(correct.getByTestId("change-reason")).toBeFocused();
  await correct.getByTestId("change-reason").fill("counted twice");
  await correct.getByTestId("correct-amount").fill("7000");
  await correct.getByTestId("correct-submit").click();

  // The page lands on the successor, which says what it corrects; the link
  // opens the original as it was — not the successor again.
  await expect(page.getByTestId("lineage-banner")).toBeVisible({ timeout: HELD_ENTRY_TIMEOUT });
  await expect(page).not.toHaveURL(originalUrl);
  await page.getByTestId("lineage-previous").click();
  await expect(page).toHaveURL(/original=1/);
  await expect(page.getByTestId("lineage-successor")).toBeVisible();
  await page.getByTestId("lineage-successor").click();
  await expect(page).not.toHaveURL(/original=1/);
  await expect(page.getByTestId("lineage-banner")).toBeVisible();

  // The journal badges the reversal, and the successor as a correction.
  await page.goto("/cashbook");
  await expect(page.getByTestId("reversal-badge").first()).toBeVisible();
  await expect(page.getByTestId("successor-badge").first()).toBeVisible();
});

test("a transfer and an adjustment have pages of their own, reached from the cash book", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/cashbook");
  await expect(page.getByTestId("sync-online")).toBeAttached();

  const menu = page.getByTestId("cashbook-corrections");
  await menu.locator("summary").click();
  await menu.locator('a[href="/cashbook/transfers/new"]').click();
  await expect(page).toHaveURL(/\/cashbook\/transfers\/new$/);
  const transfer = page.getByTestId("transfer-form");
  await expect(transfer.getByTestId("form-actions")).toBeVisible();
  await transfer.getByTestId("transfer-amount").fill("1500");
  await transfer.getByTestId("transfer-label").fill("fund top-up, journey spec");
  // The entry is read back before it is saved: the amount and both accounts.
  await expect(page.getByTestId("transfer-preview")).toContainText(/1\s?500/);
  await transfer.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expect(page.getByTestId("toast")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  await page.goto("/cashbook");
  await menu.locator("summary").click();
  await menu.locator('a[href="/cashbook/adjustments/new"]').click();
  await expect(page).toHaveURL(/\/cashbook\/adjustments\/new$/);
  await page.getByTestId("adjustment-amount").fill("250");
  await page.getByTestId("adjustment-reason").fill("coins found in the box");
  await expect(page.getByTestId("adjustment-preview")).toContainText(/250/);
  // The adjustment's own form: the rail's sign-out is a submit too, hidden on a phone.
  await page
    .locator("form")
    .filter({ has: page.getByTestId("adjustment-reason") })
    .locator('button[type="submit"]')
    .click();
  await expect(page.getByTestId("toast")).toBeVisible();

  await page.goto("/cashbook");
  await expect(page.getByTestId("journal").getByText("coins found in the box")).toBeVisible();
  // Read with both accounts, the transfer is one line: what it moved, and how
  // it went from one account to the other under its label.
  await expect(page.getByTestId("journal").getByText("fund top-up, journey spec")).toHaveCount(1);
});

test("an expense saved on its page is one tap from its receipt", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses/new");
  const form = page.getByTestId("add-expense");
  await expect(page.getByTestId("sync-online")).toBeAttached();
  await form.locator('input[name="amount"]').fill("4200");
  await form.locator('input[name="description"]').fill("Brake pads, journey spec");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  // The last expenses sit under the form, the one just saved first, each a
  // row into its page — where the receipt is photographed.
  const recent = page.getByTestId("recent-expenses");
  const row = recent.locator('a[href^="/expenses/"]').first();
  await expect(row).toContainText("Brake pads, journey spec");
  await row.click();
  await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]+$/);
  await expect(page.getByTestId("attachment-take-photo")).toBeVisible();
});

test("Enter saves a partial amount with its reason", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "92", make: "TVS", price: "500000" });
  await page.goto("/today");
  const card = page.getByTestId("motorcycle-92");
  await card.getByTestId("record-other").click();
  await expect(card.getByTestId("amount")).toBeFocused();
  // Below half the target: exactly half is an agreed half day, asked nothing.
  await card.getByTestId("amount").fill("2500");
  await card.getByTestId("reason").selectOption("RAIN");
  await card.getByTestId("amount").press("Enter");
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
  await expect(card).toContainText(/2\s?500/);
});

test("the day restates its date where the entry is made when it is not today", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  const yesterday = businessDay(-1);
  await page.goto(`/today?day=${yesterday}`);
  await expect(page.getByTestId("past-day-notice")).toBeVisible();
  // The day's own number, in the summary the cards sit under.
  await expect(page.getByTestId("day-summary")).toContainText(String(Number(yesterday.slice(8))));
});

test("a partner's capital opens on their own figure, before the fleet's", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/capital");
  const mine = page.getByTestId("my-position");
  await expect(mine).toBeVisible();
  const box = await mine.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeLessThan(400);
});

test("the journal is ruled by day, and the newest day's rule carries the balance today", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  // Two movements on two days, so the journal has days to rule, and words
  // for the search below to find.
  await addExpense(page, {
    amount: "900",
    description: "Oil, journey spec",
    date: businessDay(-1),
  });
  await addExpense(page, { amount: "600", description: "Fuse, journey spec" });
  await page.goto("/cashbook");
  const journal = page.getByTestId("journal");
  // The list opens on a day, not on a line: rows sit under their day and no
  // longer restate it.
  await expect(journal.locator("li").first()).toHaveAttribute("data-testid", "journal-day");
  await expect(journal.getByTestId("journal-row").first()).toBeVisible();

  // The newest day's rule carries the balance at its end. Nothing is dated
  // after today, so that is the balance the screen opens on — the same
  // figure, from a different sum.
  const digits = (text: string) => text.replace(/\D/g, "");
  const today = await page.getByTestId("balance-today").locator(".figure").innerText();
  const ruled = await page
    .getByTestId("journal-day")
    .first()
    .getByTestId("day-balance")
    .innerText();
  expect(digits(today)).not.toBe("");
  expect(digits(ruled)).toBe(digits(today));

  // A search keeps rows back, so no rule pretends to a balance.
  await page.goto("/cashbook?q=journey%20spec");
  await expect(page.getByTestId("journal-day").first()).toBeVisible();
  await expect(page.getByTestId("day-balance")).toHaveCount(0);
});

test("the sticky save sits above the phone's bar on every form page", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  for (const path of [
    "/fleet/new",
    "/drivers/new",
    "/tasks/new",
    "/logbook/new",
    "/capital/contributions/new",
    "/capital/payouts/new",
    "/debts/new",
  ]) {
    await page.goto(path);
    const actions = page.getByTestId("form-actions");
    await expect(actions, path).toBeVisible();
    await expect(actions, path).toHaveAttribute("data-variant", "sticky");
    const box = await actions.boundingBox();
    expect(box, path).not.toBeNull();
    // Within the viewport, above the bottom bar, without scrolling.
    expect(box!.y + box!.height, path).toBeLessThanOrEqual(800 - 64);
  }
});

test("the pages these journeys walk through hold no serious accessibility violation", async ({
  page,
}) => {
  // The door, before anyone is signed in.
  await page.goto("/sign-in");
  await expectNoSeriousViolations(page, "/sign-in");

  await signIn(page, MANAGER.identifier);
  for (const path of [
    "/today",
    `/today?day=${businessDay(-1)}`,
    "/cashbook",
    "/cashbook/transfers/new",
    "/cashbook/adjustments/new",
    "/expenses/new",
    "/fleet/new",
    "/debts/new",
  ]) {
    await page.goto(path);
    await expect(page.getByTestId("sync-online")).toBeAttached();
    await expectNoSeriousViolations(page, path);
  }

  // A record's own page, reached as the journeys reach it: from its list. The
  // records are this test's own: a retry starts a new worker, whose
  // `beforeAll` empties what the tests before this one had written.
  //
  // A tap commits the URL on the record's skeleton (`loading.tsx`); its title
  // and its content stream in after. On a database that was slow for a moment
  // (CI, 2026-10-02) axe read the document in between, with no title at all.
  // The header is the page: axe reads the page once it is there.
  await addMotorcycle(page, { number: "93", make: "Haojue", price: "500000" });
  const card = await collectFullDay(page, "93");
  await card.locator('a[href^="/revenues/"]').click();
  await expect(page).toHaveURL(/\/revenues\/[0-9a-f-]+$/);
  await expect(page.getByTestId("record-kind")).toBeVisible();
  await expectNoSeriousViolations(page, "a day's takings");

  await addExpense(page, { amount: "1300", description: "Chain oil, journey spec" });
  const row = page.getByTestId("recent-expenses").locator('a[href^="/expenses/"]').first();
  await expect(row).toContainText("Chain oil, journey spec");
  await row.click();
  await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]+$/);
  await expect(page.getByTestId("record-kind")).toBeVisible();
  await expectNoSeriousViolations(page, "an expense");

  await signInAs(page, PARTNER.identifier);
  await page.goto("/capital");
  await expect(page.getByTestId("my-position")).toBeVisible();
  await expectNoSeriousViolations(page, "/capital, as a partner");
});

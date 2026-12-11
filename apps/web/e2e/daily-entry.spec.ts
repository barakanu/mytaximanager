import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn, signInAs } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";
import { figurePattern } from "./support/money";
import {
  addExpense,
  addMotorcycle,
  openDisclosureContaining,
  voidOpenRecord,
} from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * The loop the whole application exists for: the manager records a day, and the
 * partners can immediately read what it adds up to.
 *
 * Each test records what it reads, on a motorcycle or a day of its own.
 */

test.describe.configure({ timeout: 60_000 });

test.beforeAll(() => {
  resetDatabase();
});

test("the manager records a full day in one tap", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "1", make: "EZE", price: "590000" });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-1");
  await expect(card).toBeVisible();

  // The common case is a single button.
  await card.getByTestId("collect-full").click();

  // Once recorded, the entry controls give way to the figure, with a moment to
  // take it back — and then the server's own row brings the record's page
  // with it, where the corrections live.
  await expect(card.getByTestId("collect-full")).toHaveCount(0);
  await expect(page.getByTestId("undo-bar")).toBeVisible();
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
  await expect(page.getByTestId("undo-bar")).toHaveCount(0);
});

test("a shortfall cannot be recorded without a reason", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "2", make: "Boxer", price: "400000" });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-2");
  await card.getByTestId("record-other").click();
  // Below half the target: exactly half is an agreed half day, asked nothing.
  await card.getByTestId("amount").fill("2500");

  // The reason appears as soon as the amount falls below the target, and saving
  // is refused, in words beside the field, until it is answered.
  await expect(card.getByTestId("reason")).toBeVisible();
  await card.getByTestId("save").click();
  await expect(card.getByTestId("reason")).toHaveAttribute("aria-invalid", "true");
  await expect(card.getByTestId("reason")).toBeFocused();
  await expect(card.getByTestId("amount")).toBeVisible();

  await card.getByTestId("reason").selectOption("RAIN");
  await card.getByTestId("save").click();

  await expect(card.getByTestId("record-other")).toHaveCount(0);
});

test("an amount far above the target is confirmed before it is recorded", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "4", make: "TVS", price: "420000" });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-4");
  await card.getByTestId("record-other").click();
  await card.getByTestId("amount").fill("999999");
  await card.getByTestId("save").click();

  // The first tap only asks: a slipped zero is corrected here or not at all.
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card.getByTestId("record-other")).toHaveCount(0);
  await expect(card.getByTestId("amount")).toBeVisible();

  await card.getByTestId("save").click();
  await expect(card.getByTestId("amount")).toHaveCount(0);
  await expect(card.getByTestId("open-record")).toHaveCount(1);
});

test("'other' as a reason needs a note saying what it was", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "5", make: "Bajaj", price: "410000" });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-5");
  await card.getByTestId("record-none").click();
  await card.getByTestId("reason").selectOption("OTHER");
  await card.getByTestId("save").click();
  await expect(card.getByTestId("note")).toHaveAttribute("aria-invalid", "true");
  await expect(card.getByTestId("note")).toBeFocused();

  await card.getByTestId("note").fill("Road closed by the police");
  await card.getByTestId("save").click();
  await expect(card.getByText("Road closed by the police")).toBeVisible();
});

test("a day that was missed can still be recorded afterwards", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "3", make: "Sanili", price: "450000" });

  // A Monday well in the past: the fleet works Monday to Friday, and the day
  // has to be one the entry screen expects something on.
  await page.goto("/today?day=2026-06-01");
  // Said to whoever is recording it, and to nobody else (see the partner below).
  await expect(page.getByTestId("past-day-notice")).toBeVisible();
  const card = page.getByTestId("motorcycle-3");
  await card.getByTestId("collect-full").click();
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });

  // Today is still empty: the entry landed on the day that was asked for.
  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-3").getByTestId("collect-full")).toBeVisible();

  // And the day it landed on still shows it after a reload.
  await page.goto("/today?day=2026-06-01");
  await expect(page.getByTestId("motorcycle-3").getByTestId("collect-full")).toHaveCount(0);
});

test("the screen is named for the day it shows", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  const title = page.locator("main h1");
  await expect(title).toBeVisible();
  const today = await title.innerText();

  // Yesterday is not today, and the largest letters on the page say so; from
  // today the arrow is the one way there.
  await expect(page.getByTestId("day-today")).toHaveCount(0);
  await page.getByTestId("day-previous").click();
  await expect(page).toHaveURL(/\/today\?day=\d{4}-\d{2}-\d{2}$/);
  await expect(title).not.toHaveText(today);
  const yesterday = await title.innerText();

  // The day before is named by neither word.
  await page.getByTestId("day-previous").click();
  await expect(title).not.toHaveText(yesterday);
  await expect(title).not.toHaveText(today);

  await page.getByTestId("day-today").click();
  await expect(title).toHaveText(today);
});

test("a day that has not happened is refused", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "6", make: "Haojue", price: "450000" });

  // The screen answers with the current day rather than an error page, and the
  // forward link is gone, so there is no way to walk into the future.
  await page.goto("/today?day=2099-01-01");
  await expect(page.getByTestId("day-previous")).toBeVisible();
  await expect(page.getByTestId("day-next")).toHaveCount(0);
  await expect(page.getByTestId("motorcycle-6")).toBeVisible();
});

test("a cost paid in the field is recorded from the entry screen", async ({ page }) => {
  await signIn(page, MANAGER.identifier);

  await page.goto("/today");
  await page.getByTestId("quick-expense").click();
  await page.getByTestId("quick-expense-amount").fill("2500");
  await page.getByTestId("quick-expense-category").selectOption("FUEL");
  await page.getByTestId("quick-expense-description").fill("Fuel, moto 1");
  await page.getByTestId("quick-expense-save").click();

  await expect(page.getByTestId("quick-expense")).toBeVisible();
  await expectDeviceQueueEmpty(page);
  await page.goto("/expenses");
  await expect(page.getByTestId("expense-list").getByText("Fuel, moto 1")).toBeVisible();
});

test("a mistake is corrected by a reversing entry, never by a deletion", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addExpense(page, { amount: "7500", description: "Chain, moto 1" });

  // The list is rows that open the record's page; the void lives there,
  // folded away behind a summary, and asks for a reason.
  await page.goto("/expenses");
  const row = page.getByTestId("expense-list").locator("li").filter({ hasText: "Chain, moto 1" });
  await expect(row).toBeVisible();
  await row.getByRole("link").click();
  await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]+$/);
  await voidOpenRecord(page, "wrong motorcycle");

  // The row is still in the list, struck through.
  await page.goto("/expenses");
  await expect(row).toBeVisible();
  await expect(row.getByText("Chain, moto 1", { exact: true })).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );

  // And the journal carries both movements: the expense and its opposite.
  await page.goto("/cashbook");
  const legs = page.getByTestId("journal").locator("li").filter({ hasText: "Chain, moto 1" });
  await expect(legs).toHaveCount(2);
  // Each line opens the record it came from; today's balance is set apart.
  await expect(legs.first().getByRole("link").first()).toHaveAttribute(
    "href",
    /^\/expenses\/[0-9a-f-]{36}$/,
  );
  await expect(page.getByTestId("balance-today")).toBeVisible();
});

test("an adjustment reconciles a discrepancy in the open", async ({ page }) => {
  await signIn(page, MANAGER.identifier);

  // Transfers and adjustments are two rare operations with pages of their
  // own, reached from the cash book's header, so they never stand between
  // the reader and the movements.
  await page.goto("/cashbook/adjustments/new");
  await page.getByTestId("adjustment-amount").fill("1500");
  await page.getByTestId("adjustment-direction").selectOption("OUT");
  await page.getByTestId("adjustment-reason").fill("note missing from the box");
  await page
    .locator("form")
    .filter({ has: page.getByTestId("adjustment-reason") })
    .locator('button[type="submit"]')
    .click();
  await expect(page.getByTestId("toast")).toBeVisible();

  await page.goto("/cashbook");
  await expect(page.getByTestId("journal").getByText("note missing from the box")).toBeVisible();
});

test("the books can be taken away as a file", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/cashbook");

  // The files are folded behind one "Exporter" in the page header.
  await openDisclosureContaining(page, "export-journal");
  const download = page.waitForEvent("download");
  await page.getByTestId("export-journal").click();
  const file = await download;

  expect(file.suggestedFilename()).toMatch(/^mytaximanager-journal-\d{4}-\d{2}-\d{2}-/);

  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const content = Buffer.concat(chunks).toString("utf8");

  // A byte-order mark, then the header: what a spreadsheet needs to read it as
  // UTF-8 rather than as the machine's legacy code page.
  expect(content.startsWith("﻿")).toBe(true);
  expect(content.split("\r\n")[0]).toContain("amount_minor_units,amount,currency");
});

test("a screen built on one dataset totals it and exports it for its own period", async ({
  page,
}) => {
  // A month of its own, well back, so what the screen adds up is only what
  // this test recorded: fuel that counts, and a repair voided that does not.
  const from = "2026-04-01";
  const to = "2026-04-30";
  await signIn(page, MANAGER.identifier);
  await addExpense(page, {
    amount: "2500",
    category: "FUEL",
    description: "Fuel, April",
    date: "2026-04-07",
  });
  await addExpense(page, {
    amount: "7500",
    category: "REPAIR",
    description: "Chain, April",
    date: "2026-04-08",
  });
  await page.goto(`/expenses?from=${from}&to=${to}`);
  await page
    .getByTestId("expense-list")
    .locator("li")
    .filter({ hasText: "Chain, April" })
    .getByRole("link")
    .click();
  await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]+$/);
  await voidOpenRecord(page, "bought for another fleet");

  await page.goto(`/expenses?from=${from}&to=${to}`);
  const total = page.getByTestId("expenses-total");
  await expect(total).toContainText(figurePattern("2500"));
  await expect(total).not.toContainText(figurePattern("10000"));

  // The file is folded behind one "Exporter" in the header, and covers the
  // screen's own period.
  const link = page.getByTestId("export-expenses");
  await expect(link).toHaveAttribute("href", `/api/export/expenses?from=${from}&to=${to}`);
  await page.getByTestId("export-menu").locator("summary").click();
  const download = page.waitForEvent("download");
  await link.click();
  expect((await download).suggestedFilename()).toMatch(/^mytaximanager-expenses-/);

  // A category's bar narrows the list, its total and its export; the chip
  // lifts it. The bar is found by where it leads, not by its wording.
  await page.getByTestId("by-category").locator('a[href*="category=FUEL"]').first().click();
  await expect(page).toHaveURL(/category=FUEL/);
  await expect(page.getByTestId("expense-filters")).toBeVisible();
  await expect(page.getByTestId("expenses-total")).toContainText(figurePattern("2500"));
  await expect(page.getByTestId("export-expenses")).toHaveAttribute("href", /category=FUEL/);
  await page.getByTestId("expense-filters").getByRole("link").click();
  await expect(page).not.toHaveURL(/category=/);

  // The performance screen offers its takings the same way, behind its header's "Exporter".
  await page.goto("/performance");
  await openDisclosureContaining(page, "export-revenues");
  await expect(page.getByTestId("export-revenues")).toBeVisible();
});

test("a partner reads the figures but cannot record", async ({ page }) => {
  // A motorcycle in service since January, which the day's screen lists.
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "12", make: "Haojue", price: "450000" });

  await signInAs(page, PARTNER.identifier);
  await expect(page).toHaveURL(/dashboard/);

  await page.goto("/today");
  await expect(page).toHaveURL(/today/);
  await expect(page.getByTestId("collect-full")).toHaveCount(0);

  // A day already over is read the same way: the page says it is read-only,
  // and does not tell a partner that they are recording it.
  await page.goto("/today?day=2026-06-01");
  await expect(page.getByTestId("read-only-day")).toBeVisible();
  await expect(page.getByTestId("motorcycle-12")).toBeVisible();
  await expect(page.getByTestId("past-day-notice")).toHaveCount(0);
});

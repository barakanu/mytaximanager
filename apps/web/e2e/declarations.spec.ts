import { expect, test } from "./support/test";
import { MANAGER, asUser, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";
import { addDriver, addMotorcycle, openDisclosureContaining } from "./support/records";
import { HELD_ENTRY_TIMEOUT, SETUP_TIMEOUT } from "./support/timing";

/**
 * What lasts, declared once, and every screen following it:
 * a motorcycle taken off the road stops being asked for on the day's screen,
 * "Elle a roulé" puts it back and marks its task done, and its repair bill is
 * then offered, naming the immobilisation it paid for. The fleet's week is
 * edited in Settings, and a day it asks nothing of still takes takings on
 * request, which say they count with no target.
 */

/** The page of the motorcycle every test here works on. */
let motorcyclePath = "";

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    motorcyclePath = await addMotorcycle(page, { number: "81", make: "Haojue", price: "500000" });
    await addDriver(page, { name: "Emmy Noether", motorcycle: "81" });
    // Its own motorcycle for the week's test, whose today the first one records.
    await addMotorcycle(page, { number: "82", make: "Haojue", price: "500000" });
    await addDriver(page, { name: "Lise Meitner", motorcycle: "82" });
  });
});

test("an immobilisation stops the day asking, and “Elle a roulé” puts it back", async ({
  page,
}) => {
  test.setTimeout(SETUP_TIMEOUT);
  await signIn(page, MANAGER.identifier);

  // At the garage since the day before yesterday, with its task ticked.
  await page.goto(motorcyclePath);
  await openDisclosureContaining(page, "declare-stand-down");
  const declare = page.getByTestId("declare-stand-down");
  await declare.locator('input[name="startsOn"]').fill(businessDay(-2));
  await expect(declare.getByTestId("stand-down-open-task")).toBeChecked();
  await declare.locator('button[type="submit"]').click();
  const current = page.getByTestId("stand-down-current");
  await expect(current).toBeVisible();
  await expect(current.getByRole("link")).toHaveCount(1);
  await expect(page.getByTestId("at-garage")).toBeVisible();

  // Today stops asking: no card, a quiet line that says why.
  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-81")).toHaveCount(0);
  const line = page.getByTestId("not-asked-81");
  await expect(line).toHaveAttribute("data-owed", "STOOD_DOWN");

  // It rode today after all: back on the road, its task done, one transaction.
  await line.getByTestId("rode-again-81").locator("summary").click();
  const rode = page.getByTestId("rode-again-form-81");
  await expect(rode.getByTestId("complete-stand-down-task")).toBeChecked();
  await rode.locator('button[type="submit"]').click();
  const card = page.getByTestId("motorcycle-81");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("not-asked-81")).toHaveCount(0);
  await card.getByTestId("collect-full").click();
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });

  // Its page: on the road, the period ended yesterday, and the bill offered.
  await page.goto(motorcyclePath);
  await expect(page.getByTestId("stand-down-none")).toBeVisible();
  await expect(page.getByTestId("at-garage")).toHaveCount(0);
  await expect(page.getByTestId("stand-down-row")).toHaveCount(1);
  await page.getByTestId("record-repair-expense").click();

  // The expense opens on the repair, the motorcycle and that immobilisation.
  const form = page.getByTestId("add-expense");
  await expect(form.locator('select[name="category"]')).toHaveValue("REPAIR");
  await expect(form.getByTestId("expense-account")).toHaveValue("MAINTENANCE_FUND");
  await expect(form.getByTestId("expense-stand-down")).not.toHaveValue("");
  await expect(page.getByTestId("sync-online")).toBeAttached();
  await form.locator('input[name="amount"]').fill("15000");
  await form.locator('input[name="description"]').fill("Clutch replaced");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  // What it cost is on the motorcycle's page, and the offer is answered.
  await page.goto(motorcyclePath);
  await expect(page.getByTestId("stand-down-spent")).toBeVisible();
  await expect(page.getByTestId("record-repair-expense")).toHaveCount(0);
});

test("a day the week asks nothing of takes takings on request, with no target", async ({
  page,
}) => {
  test.setTimeout(SETUP_TIMEOUT);
  await signIn(page, MANAGER.identifier);

  // Every day a rest day, from today: the fleet's week, edited in Settings.
  await page.goto("/settings/operation");
  const week = page.getByTestId("working-week-form");
  for (const day of [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ]) {
    await week.getByTestId(`week-${day}`).selectOption("REST");
  }
  await week.getByTestId("change-reason").fill("the fleet rests this season");
  await week.locator('button[type="submit"]').click();
  await expect(week.getByTestId("form-acknowledgement")).toBeVisible();

  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-82")).toHaveCount(0);
  await expect(page.getByTestId("not-asked-82")).toHaveAttribute("data-owed", "REST");
  await page.getByTestId("record-anyway-82").click();
  const card = page.getByTestId("motorcycle-82");
  await expect(card.getByTestId("no-target-82")).toBeVisible();
  await card.getByTestId("collect-full").click();
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
});

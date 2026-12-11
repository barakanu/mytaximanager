import { type Locator, type Page, expect } from "@playwright/test";
import { businessDay } from "./calendar";
import { expectDeviceQueueEmpty } from "./device";
import { HELD_ENTRY_TIMEOUT } from "./timing";

/**
 * What a spec builds its data with: the manager's own forms, driven the way a
 * thumb drives them, each helper waiting until the server holds what it wrote.
 *
 * A spec builds everything it reads — through these, in its own `beforeAll` or
 * test — so a file passes alone, in any order, and after any other file. A
 * helper that returned on the form's own word left an entry on the device of a
 * browser that was about to close, and the next test read a server that had
 * never received it.
 */

/**
 * Opens the disclosure a form sits inside, if it is not already open.
 *
 * Record forms on the management screens are folded away behind a summary, so
 * that the thing the screen exists to show is what greets the reader.
 */
export async function openDisclosureContaining(page: Page, testId: string): Promise<void> {
  const form = page.getByTestId(testId);
  // A lazy disclosure renders its form only once opened, so the form cannot
  // be what finds it: such a panel carries the form's id with `-disclosure`.
  const details = (await page.locator("details", { has: form }).count())
    ? page.locator("details", { has: form }).first()
    : page.getByTestId(`${testId}-disclosure`);
  if (await details.evaluate((el) => (el as HTMLDetailsElement).open)) return;
  await details.locator("summary").click();
  await expect
    .poll(async () => details.evaluate((el) => (el as HTMLDetailsElement).open))
    .toBe(true);
  await expect(form).toBeVisible();
}

/**
 * Chooses the option whose label mentions `text`, by its value.
 *
 * The labels on the fleet's selects carry more than the name — "Lise Meitner ·
 * moto 21", "Moto 25 · sans chauffeur" — and are worded by the catalogue,
 * which a test does not spell out.
 */
export async function chooseOptionMentioning(select: Locator, text: string): Promise<void> {
  const option = select.locator("option", { hasText: text });
  await select.selectOption((await option.getAttribute("value")) ?? "");
}

/**
 * Records an expense through its own page, `/expenses/new`.
 *
 * The form sends through the on-device queue, which refuses an entry before
 * the queue's owner is named: the sync indicator says when it is, so the
 * submit waits for it. The form's word that the entry was kept is waited for,
 * then the emptied description that follows it — and then the device's queue,
 * since "kept" is also what the form says of an entry still on its way.
 */
export async function addExpense(
  page: Page,
  values: {
    amount: string;
    description: string;
    category?: string;
    date?: string;
    supplier?: string;
    /** Which motorcycle, as the position in the form's list; the first is "general cost". */
    motorcycleOption?: number;
    /** The bill is owed: the form opens a supplier debt instead of taking cash. */
    onCredit?: boolean;
    /** When that bill falls due: a day that may lie ahead of the fleet's today. */
    dueOn?: string;
  },
): Promise<void> {
  await page.goto("/expenses/new");
  const form = page.getByTestId("add-expense");
  await expect(form).toBeVisible();
  await expect(page.getByTestId("sync-online")).toBeAttached();
  if (values.date) await form.locator('input[type="date"]').fill(values.date);
  await form.locator('input[name="amount"]').fill(values.amount);
  if (values.category) await form.locator('select[name="category"]').selectOption(values.category);
  if (values.onCredit) {
    await form.getByTestId("expense-otherwise").locator("summary").click();
    await form.getByTestId("expense-settlement").selectOption("CREDIT");
  }
  if (values.dueOn) await form.locator('input[name="dueOn"]').fill(values.dueOn);
  if (values.motorcycleOption !== undefined) {
    await form
      .locator('select[name="motorcycleId"]')
      .selectOption({ index: values.motorcycleOption });
  }
  await form.locator('input[name="description"]').fill(values.description);
  if (values.supplier) await form.locator('input[name="supplier"]').fill(values.supplier);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expect(form.locator('input[name="description"]')).toHaveValue("");
  await expectDeviceQueueEmpty(page);
}

/** The path of a record's own page: where the form that added it lands. */
const MOTORCYCLE_PAGE = /\/fleet\/[0-9a-f-]+$/;
const DRIVER_PAGE = /\/drivers\/[0-9a-f-]+$/;

/**
 * Adds a motorcycle through its own page, and answers with the path of the
 * page the fleet then opens for it.
 *
 * The service date is filled in unless the caller empties it on purpose:
 * `null` is a motorcycle bought and not yet working.
 */
export async function addMotorcycle(
  page: Page,
  values: {
    number: string;
    make: string;
    price: string;
    plate?: string;
    enteredServiceOn?: string | null;
  },
): Promise<string> {
  await page.goto("/fleet/new");
  const form = page.getByTestId("add-motorcycle");
  await form.locator('input[name="number"]').fill(values.number);
  await form.locator('input[name="make"]').fill(values.make);
  if (values.plate) await form.locator('input[name="plate"]').fill(values.plate);
  await form.locator('input[name="purchasePrice"]').fill(values.price);
  await form.locator('input[name="acquiredOn"]').fill("2026-01-02");
  await form
    .locator('input[name="enteredServiceOn"]')
    .fill(values.enteredServiceOn ?? "2026-01-05");
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(MOTORCYCLE_PAGE);
  return new URL(page.url()).pathname;
}

/**
 * Sells the motorcycle whose page `addMotorcycle` left open, yesterday, and
 * records the price it fetched: what puts a sale's link and its void on the
 * page.
 */
export async function sellMotorcycle(page: Page, number: string, price = "320000"): Promise<void> {
  const edit = page.getByTestId(`edit-motorcycle-${number}`);
  await edit.locator("summary").click();
  await edit.locator('select[name="status"]').selectOption("SOLD");
  await edit.getByTestId(`left-service-${number}`).fill(businessDay(-1));
  await edit.getByTestId("change-reason").fill("sold the motorcycle");
  await edit.locator('button[type="submit"]').click();

  const sale = page.getByTestId("sale");
  await expect(sale).toBeVisible();
  // Sold with no price recorded, the page opens straight onto the form for
  // it; a click on the summary would fold it away again.
  await expect(sale.locator("details").first()).toHaveJSProperty("open", true);
  const form = sale.getByTestId(/^sale-/);
  await form.locator('input[name="amount"]').fill(price);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("sale-live")).toBeVisible();
}

/**
 * Adds a driver through their own page — with the motorcycle they take, when
 * `motorcycle` names one — and answers with the path of the page the roster
 * then opens for them.
 */
export async function addDriver(
  page: Page,
  values: { name: string; phone?: string; joinedOn?: string; motorcycle?: string },
): Promise<string> {
  await page.goto("/drivers/new");
  const form = page.getByTestId("add-driver");
  await form.locator('input[name="name"]').fill(values.name);
  if (values.phone) await form.locator('input[name="phone"]').fill(values.phone);
  await form.locator('input[name="joinedOn"]').fill(values.joinedOn ?? "2026-01-10");
  if (values.motorcycle) {
    await chooseOptionMentioning(form.locator('select[name="motorcycleId"]'), values.motorcycle);
  }
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(DRIVER_PAGE);
  return new URL(page.url()).pathname;
}

/**
 * Records a full day's takings for one motorcycle in one tap, on `day` or on
 * today, and waits for the server's own row: the one-tap entry stays on the
 * device for its undo window first. Leaves the day's page open on the card.
 */
export async function collectFullDay(page: Page, number: string, day?: string): Promise<Locator> {
  await page.goto(day ? `/today?day=${day}` : "/today");
  const card = page.getByTestId(`motorcycle-${number}`);
  await card.getByTestId("collect-full").click();
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
  return card;
}

/**
 * Opens a debt on its own page, then finds its row on the debts screen.
 *
 * The form goes through the on-device queue: the acknowledgement it shows is
 * the device's, and the row is the server's, so the queue is waited out before
 * the list is read. The row is returned for whatever the test does next —
 * every correction lives on the debt's page, which the row opens.
 */
export async function addDebt(
  page: Page,
  values: {
    type: "SUPPLIER" | "DRIVER_LOAN";
    /** The supplier, for a supplier balance. */
    counterparty?: string;
    /** The driver's name as the select shows it, for an advance. */
    driver?: string;
    amount: string;
    contractedOn?: string;
    dueOn?: string;
  },
): Promise<Locator> {
  await page.goto("/debts/new");
  const form = page.getByTestId("add-debt");
  await form.locator('select[name="type"]').selectOption(values.type);
  if (values.counterparty) {
    await form.locator('input[name="counterparty"]').fill(values.counterparty);
  }
  if (values.driver) {
    await form.locator('select[name="driverId"]').selectOption({ label: values.driver });
  }
  await form.locator('input[name="initialAmount"]').fill(values.amount);
  if (values.contractedOn)
    await form.locator('input[name="contractedOn"]').fill(values.contractedOn);
  if (values.dueOn) await form.locator('input[name="dueOn"]').fill(values.dueOn);
  await form.locator('button[type="submit"]').click();
  await expect(form.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  const party = values.counterparty ?? values.driver ?? "";
  await page.goto("/debts");
  const row = page.locator('[data-testid^="debt-"]').filter({ hasText: party }).first();
  await expect(row).toBeVisible();
  return row;
}

/**
 * Repays part of the debt whose row `addDebt` returned, from the debt's own
 * page, and waits for the repayment's link there. Leaves the debt's page open.
 */
export async function repayDebt(page: Page, row: Locator, amount: string): Promise<void> {
  await row.locator('a[href^="/debts/"]').first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  const repayments = page.locator('a[href^="/repayments/"]');
  const before = await repayments.count();
  await page
    .locator("details", { has: page.locator('[data-testid^="repay-debt-"]') })
    .locator("summary")
    .click();
  const repay = page.locator('[data-testid^="repay-debt-"]');
  await repay.getByTestId("repay-amount").fill(amount);
  await repay.locator('button[type="submit"]').click();
  await expect(repayments).toHaveCount(before + 1);
}

/**
 * Voids the record whose page is open, with `reason`, and waits for the page
 * to come back as a voided record: no void left to make.
 */
export async function voidOpenRecord(page: Page, reason: string): Promise<void> {
  const voidForm = page.getByTestId("void-form");
  await voidForm.locator("summary").click();
  await voidForm.getByTestId("void-reason").fill(reason);
  await voidForm.locator('button[type="submit"]').click();
  await expect(page.getByTestId("void-form")).toHaveCount(0);
}

/**
 * Records a partner's contribution on its own page, then finds its row on the
 * capital screen. The form is bound to a server action and acknowledges once
 * the server has the entry, so the row is there on the next load.
 */
export async function addContribution(
  page: Page,
  values: { partner: string; amount: string; reference?: string; purpose?: string },
): Promise<Locator> {
  await page.goto("/capital/contributions/new");
  const form = page.getByTestId("add-contribution");
  await form.locator('select[name="partnerId"]').selectOption({ label: values.partner });
  await form.locator('input[name="amount"]').fill(values.amount);
  if (values.reference) await form.locator('input[name="reference"]').fill(values.reference);
  if (values.purpose) await form.locator('input[name="purpose"]').fill(values.purpose);
  await form.locator('button[type="submit"]').click();
  await expect(form.getByTestId("form-acknowledgement")).not.toBeEmpty();

  await page.goto("/capital");
  const row = page
    .getByTestId("contributions")
    .locator("li")
    .filter({ hasText: values.reference ?? values.partner })
    .first();
  await expect(row).toBeVisible();
  return row;
}

/** Records money paid out to a partner, the way `addContribution` records money put in. */
export async function addPayout(
  page: Page,
  values: { partner: string; amount: string; reference?: string; note?: string },
): Promise<Locator> {
  await page.goto("/capital/payouts/new");
  const form = page.getByTestId("add-payout");
  await form.locator('select[name="partnerId"]').selectOption({ label: values.partner });
  await form.locator('input[name="amount"]').fill(values.amount);
  if (values.reference) await form.locator('input[name="reference"]').fill(values.reference);
  if (values.note) await form.locator('input[name="note"]').fill(values.note);
  await form.locator('button[type="submit"]').click();
  await expect(form.getByTestId("form-acknowledgement")).not.toBeEmpty();

  await page.goto("/capital");
  const row = page
    .getByTestId("payouts")
    .locator("li")
    .filter({ hasText: values.reference ?? values.partner })
    .first();
  await expect(row).toBeVisible();
  return row;
}

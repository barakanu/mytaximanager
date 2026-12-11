import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn, signInAs } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";
import { money } from "./support/money";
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
  voidOpenRecord,
} from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * The management records nothing else drives end to end: a move between the
 * two accounts, a driver put on a motorcycle, and the corrections of a partner's
 * contribution and of a repayment — and every record's own page, which says
 * what kind of record it shows, labels its amount, and offers the same
 * corrections as the list it came from.
 *
 * Each test records what it corrects. Every wait is on something only the
 * server can produce — a journal line, a card re-rendered with the assignment,
 * the note a void leaves — never on the form's own optimistic state.
 */

test.beforeAll(() => {
  resetDatabase();
});

/** What every record's page shows: the kind above the title, the amount labelled. */
async function expectRecordPage(page: Page, path: RegExp, amount: RegExp): Promise<void> {
  await expect(page).toHaveURL(path);
  await expect(page.getByTestId("record-kind")).toBeVisible();
  await expect(page.getByTestId("record-amount")).toContainText(amount);
  await expect(page.getByTestId("record-back")).toBeVisible();
}

/** The reason a void left, and who gave it, where the control was. */
async function expectVoidExplained(page: Page, reason: string): Promise<void> {
  const main = page.getByRole("main");
  await expect(main.getByText(reason, { exact: false }).first()).toBeVisible();
  await expect(main.getByText(MANAGER.name, { exact: false }).first()).toBeVisible();
}

/**
 * The journal lines and the change history are folded away on a record's
 * page — read rarely, and in the books' own vocabulary. Opened here when a
 * test reads them, the way a thumb would.
 */
async function openFold(page: Page, testId: string): Promise<void> {
  // The id names the `details` itself (the history) or a box around it (the
  // journal): whichever it is, the fold is the first `details` from there.
  const details = page
    .locator(`details[data-testid="${testId}"], [data-testid="${testId}"] details`)
    .first();
  if (await details.evaluate((el) => (el as HTMLDetailsElement).open)) return;
  await details.locator("summary").click();
  await expect
    .poll(async () => details.evaluate((el) => (el as HTMLDetailsElement).open))
    .toBe(true);
}

/** A contribution recorded and then voided, found again on the capital screen. */
async function voidedContribution(page: Page, reference: string, reason: string) {
  const row = await addContribution(page, { partner: PARTNER.name, amount: "125000", reference });
  // The correction lives on the record's own page, which the row opens.
  await row.locator("a").first().click();
  await expectRecordPage(page, /\/contributions\//, /125\s?000/);
  await voidOpenRecord(page, reason);
  return row;
}

/** A supplier debt with one repayment, which is then voided from its own page. */
async function debtWithVoidedRepayment(page: Page, supplier: string, reason: string) {
  const row = await addDebt(page, {
    type: "SUPPLIER",
    counterparty: supplier,
    amount: "50000",
    contractedOn: "2026-06-01",
  });
  await repayDebt(page, row, "10000");

  // Exact figures on a debt's page, never rounded ones.
  await expect(page.getByTestId("debt-outstanding")).toContainText(money(40_000));

  // The repayment has a page of its own, where it is voided.
  await page.locator('a[href^="/repayments/"]').click();
  await expectRecordPage(page, /\/repayments\/[0-9a-f-]+$/, /10\s?000/);
  await voidOpenRecord(page, reason);
  return row;
}

test("a transfer moves cash into the maintenance fund, and is voided with its reason", async ({
  page,
}) => {
  const label = "Tyres set aside";
  const reason = "wrong amount counted";

  await signIn(page, MANAGER.identifier);
  // The transfer has a page of its own, reached from the cash book's header.
  await page.goto("/cashbook/transfers/new");
  const form = page.getByTestId("transfer-form");
  await form.getByTestId("transfer-amount").fill("1500");
  await form.getByTestId("transfer-from").selectOption("CASH");
  await form.getByTestId("transfer-to").selectOption("MAINTENANCE_FUND");
  await form.getByTestId("transfer-label").fill(label);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  // One line in the journal read with both accounts, its two legs under its
  // label: out of the cash box, into the fund.
  await page.goto("/cashbook");
  const legs = page.getByTestId("journal").locator("li").filter({ hasText: label });
  await expect(legs).toHaveCount(1);
  await expect(legs).toContainText(money(-1500, { signed: true }));
  await expect(legs).toContainText(money(1500, { signed: true }));
  // Read one account at a time, each account's leg is its own line.
  await page.goto("/cashbook?account=CASH");
  await expect(page.getByTestId("journal").locator("li").filter({ hasText: label })).toContainText(
    money(-1500, { signed: true }),
  );
  await page.goto("/cashbook");

  // The correction is made on the movement, not in the journal: a journal line
  // is one leg of two, and offering the control on a line meant a rule about
  // which of the two was allowed to carry it.
  await expect(legs.filter({ has: page.getByTestId("void-form") })).toHaveCount(0);
  await legs.first().locator('a[href^="/transfers/"]').click();
  await expectRecordPage(page, /\/transfers\//, /1\s?500/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/cashbook");

  const pageLegs = page.getByTestId("transfer-leg");
  await expect(pageLegs).toHaveCount(2);
  await voidOpenRecord(page, reason);

  // The movement's own page reads as one voided transfer — its two legs struck
  // through, the reason and who gave it — not as four amounts that cancel out.
  for (const amount of [money(-1500, { signed: true }), money(1500, { signed: true })]) {
    await expect(pageLegs.getByText(amount, { exact: true })).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
  }
  // The reason appears on the void note and again in the history panel.
  await expectVoidExplained(page, reason);

  // Back in the journal: two movements now, and that is the point — nothing
  // was removed. The transfer that was recorded stays exactly where it was,
  // and the one that gave it back carries the reason; one account at a time,
  // each is still its legs.
  await page.goto("/cashbook");
  await expect(legs).toHaveCount(2);
  await expect(legs.filter({ hasText: reason })).toHaveCount(1);
  await expect(legs.filter({ hasNotText: reason })).toHaveCount(1);
  await page.goto("/cashbook?account=MAINTENANCE_FUND");
  await expect(legs).toHaveCount(2);
  await expect(legs.filter({ hasText: reason })).toHaveCount(1);
});

test("a driver put on a motorcycle is the one the entry screen names", async ({ page }) => {
  const driver = "Lise Meitner";

  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "8", make: "Yamaha", price: "610000" });

  await addDriver(page, { name: driver, joinedOn: "2026-01-10" });
  // No assignment yet, so nothing to end.
  await expect(page.getByTestId("end-assignment")).toHaveCount(0);

  await page.getByTestId("assign-disclosure").locator("summary").click();
  const assign = page.getByTestId("assign-driver");
  await assign.locator('select[name="motorcycleId"]').selectOption({ index: 1 });
  await assign.getByTestId("change-reason").fill("first assignment");
  await assign.locator('button[type="submit"]').click();

  // The page now holds a current assignment, which is what can be ended.
  await expect(page.getByTestId("end-assignment")).toHaveCount(1);

  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-8")).toContainText(driver);
});

test("a day's takings are voided from their own page, which names the kind", async ({ page }) => {
  const reason = "counted on the wrong motorcycle";

  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "18", make: "Yamaha", price: "610000" });
  const card = await collectFullDay(page, "18");

  await card.locator('a[href^="/revenues/"]').click();
  await expectRecordPage(page, /\/revenues\/[0-9a-f-]+$/, /\d/);
  // Back to the day the takings belong to, not to the screen in general.
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", /^\/today\?day=/);
  // Where the money went: the cash box's share and the fund's, folded away.
  await openFold(page, "record-journal");
  const lines = page.getByTestId("ledger-line");
  await expect(lines).toHaveCount(2);

  // Re-rendered as a voided record: nothing left to correct, the reason and
  // its author where the control was, and both legs struck through.
  await voidOpenRecord(page, reason);
  await expectVoidExplained(page, reason);
  // Each leg keeps its row; what it moved is struck through, as on the
  // movement's page, rather than cancelled by a line of its own.
  for (const line of await lines.all()) {
    await expect(line.locator(".line-through")).toHaveCSS("text-decoration-line", "line-through");
  }
});

test("a day's takings are corrected, shown in history, and restored from it", async ({ page }) => {
  const changeReason = "miscounted at the pump";
  const revertReason = "the first count was right";

  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "9", make: "Suzuki", price: "580000" });
  const card = await collectFullDay(page, "9");

  await card.locator('a[href^="/revenues/"]').click();
  await expectRecordPage(page, /\/revenues\/[0-9a-f-]+$/, /\d/);
  const originalAmount = (await page.getByTestId("record-amount").innerText()).trim();

  const correct = page.getByTestId("correct-revenue");
  await correct.locator("summary").click();
  await correct.getByTestId("change-reason").fill(changeReason);
  // Above the daily target so a shortfall reason is not also required.
  await correct.getByTestId("correct-amount").fill("7000");
  await correct.getByTestId("correct-submit").click();

  // The queue settles, the page refreshes onto the live successor, and the
  // history — folded, and only there once something has changed — names the
  // correction: who, why, and the new amount.
  const history = page.getByTestId("change-history");
  await expect(history).toBeAttached({ timeout: HELD_ENTRY_TIMEOUT });
  await openFold(page, "change-history");
  await expect(history.getByText(changeReason)).toBeVisible();
  await expect(page.getByTestId("record-amount")).toContainText(/7\s?000/);
  await expect(page.getByTestId("correct-revenue")).toHaveCount(1);
  await expect(history.getByTestId("history-event").filter({ hasText: changeReason })).toHaveCount(
    1,
  );

  const correctEvent = history.getByTestId("history-event").filter({ hasText: changeReason });
  await correctEvent.locator('[data-testid^="revert-"] summary').click();
  await correctEvent.getByTestId("revert-reason").fill(revertReason);
  await correctEvent.locator('button[type="submit"]').click();

  // The restore is a new live record too, so the page lands on it afresh —
  // with the amount from before the edit, and the restore itself in the
  // history, folded again until opened.
  await expect(page.getByTestId("record-amount")).toHaveText(originalAmount);
  await openFold(page, "change-history");
  await expect(history.getByText(revertReason)).toBeVisible();
});

test("an expense is completed from its own page, which names the kind and the account", async ({
  page,
}) => {
  const description = "Clutch, moto 8";
  const supplier = "Garage Volta";

  await signIn(page, MANAGER.identifier);
  await addExpense(page, { amount: "18000", description });

  // The list is rows that open the record's page: nothing is completed or
  // corrected from the list itself.
  await page.goto("/expenses");
  const row = page.getByTestId("expense-list").locator("li").filter({ hasText: description });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("expense-details")).toHaveCount(0);
  await expect(row.getByTestId("void-form")).toHaveCount(0);

  await row.locator('a[href^="/expenses/"]').click();
  await expectRecordPage(page, /\/expenses\/[0-9a-f-]+$/, /18\s?000/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/expenses");
  // Its day leads to that day's screen.
  await expect(page.locator('[data-testid^="day-link-"]').first()).toHaveAttribute(
    "href",
    /^\/today\?day=\d{4}-\d{2}-\d{2}$/,
  );
  // The one account the cost came out of.
  await openFold(page, "record-journal");
  await expect(page.getByTestId("ledger-line")).toHaveCount(1);

  // No supplier yet: the page offers to add one.
  const details = page.getByTestId("expense-details");
  await details.locator("summary").click();
  await details.getByTestId("expense-supplier").fill(supplier);
  await details.getByTestId("change-reason").fill("supplier filled in");
  await details.locator('button[type="submit"]').click();
  // Re-rendered by the server with the supplier among the facts.
  await expect(page.getByRole("main").getByText(supplier, { exact: true })).toBeVisible();

  // Back in the list, the row names its supplier.
  await page.goto("/expenses");
  await expect(row).toBeVisible();
  await expect(row).toContainText(supplier);
});

test("a cost on credit is the expense and a supplier debt, and posts nothing until it is paid", async ({
  page,
}) => {
  const description = "Clutch on credit, records spec";
  const supplier = "Garage Faraday";

  await signIn(page, MANAGER.identifier);
  await addExpense(page, {
    amount: "15000",
    description,
    category: "REPAIR",
    supplier,
    onCredit: true,
    // A bill falls due after it is written: years ahead, whenever this runs.
    dueOn: "2031-03-15",
  });

  await page.goto("/expenses");
  const row = page.getByTestId("expense-list").locator("li").filter({ hasText: description });
  await expect(row).toBeVisible();
  // The French keeps its two words on one line with a no-break space.
  await expect(row).toContainText(/À\scrédit|On credit/);

  await row.locator('a[href^="/expenses/"]').click();
  await expectRecordPage(page, /\/expenses\/[0-9a-f-]+$/, /15\s?000/);
  await expect(page.getByTestId("record-journal")).toHaveCount(0);
  await expect(page.getByTestId("ledger-line")).toHaveCount(0);

  await page.getByTestId("expense-credit-debt").click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.getByTestId("debt-credit-expense")).toContainText(description);
  await expect(page.locator("dd").filter({ hasText: /2031/ }).first()).toBeVisible();
  await expect(page.getByTestId("void-form")).toHaveCount(0);

  await page
    .locator("details", { has: page.locator('[data-testid^="repay-debt-"]') })
    .locator("summary")
    .click();
  const repay = page.locator('[data-testid^="repay-debt-"]');
  await repay.getByTestId("repay-amount").fill("15000");
  await repay.locator('button[type="submit"]').click();
  await expect(page.locator('a[href^="/repayments/"]')).toHaveCount(1);
});

test("a contribution voided with a reason stays listed, and explained on its page", async ({
  page,
}) => {
  const reason = "transfer bounced by the bank";

  await signIn(page, MANAGER.identifier);
  const row = await voidedContribution(page, "example-transfer-bounced", reason);

  // Re-rendered by the server as a voided record: no correction left to make,
  // and the reason and its author where the control was.
  await expectVoidExplained(page, reason);

  // Back in the list the row stays, struck through, and still opens the page.
  await page.goto("/capital");
  await expect(row).toBeVisible();
  await expect(row.locator('a[href^="/contributions/"]')).toHaveCount(1);
});

test("the partner reads why their contribution was cancelled", async ({ page }) => {
  const reference = "example-transfer-returned";
  const reason = "transfer returned by the bank";

  await signIn(page, MANAGER.identifier);
  await voidedContribution(page, reference, reason);

  await signInAs(page, PARTNER.identifier);
  await page.goto("/capital");
  const row = page.getByTestId("contributions").locator("li").filter({ hasText: reference });
  await expect(row).toBeVisible();

  // Why, and by whom, is on the contribution's page — which is theirs to
  // document too, as it is in the list: with nothing attached yet, a reader
  // would be shown no control.
  await row.locator('a[href^="/contributions/"]').click();
  await expectRecordPage(page, /\/contributions\//, /125\s?000/);
  await expectVoidExplained(page, reason);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/capital");
  await expect(page.getByRole("main").getByTestId("attachments")).toBeVisible();
});

test("a repayment voided with a reason gives the debt back its balance", async ({ page }) => {
  const reason = "counted against the wrong invoice";

  await signIn(page, MANAGER.identifier);
  const row = await debtWithVoidedRepayment(page, "Garage Torricelli", reason);

  // Back on the debt: the balance is whole again, and the cancelled repayment
  // stays, explained.
  await page.goto("/debts");
  await row.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.getByTestId("debt-outstanding")).toContainText(money(50_000));
  await expect(page.getByTestId("voided-repayment")).toContainText(reason);
});

test("a voided debt's own page strikes through what would be owed", async ({ page }) => {
  const supplier = "Garage Galvani";
  const reason = "opened twice";

  await signIn(page, MANAGER.identifier);
  const row = await debtWithVoidedRepayment(page, supplier, "paid against another debt");

  // Live, the balance on its page is a figure that counts.
  await page.goto("/debts");
  await row.locator('a[href^="/debts/"]').first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.getByTestId("debt-outstanding")).toHaveCSS("text-decoration-line", "none");

  // The repayment voided above keeps its page, which says what it is and leads
  // back to the debts.
  await page.locator('a[href^="/repayments/"]').first().click();
  await expectRecordPage(page, /\/repayments\/[0-9a-f-]+$/, /10\s?000/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/debts");

  // With its one repayment voided, the debt itself can be — from its page.
  await page.goto("/debts");
  await row.locator('a[href^="/debts/"]').first().click();
  await expect(page.getByTestId("void-form")).toHaveCount(1);
  await voidOpenRecord(page, reason);

  // Nothing is owed on a debt that never was, and the page says so the way
  // every voided figure does.
  await expect(page.getByTestId("debt-outstanding")).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expect(page.getByRole("main").getByText(reason, { exact: false }).first()).toBeVisible();

  // History is folded away; its lines exist once it is opened, and each one
  // still says why and opens the page again.
  await page.goto("/debts");
  const history = page.getByTestId("voided-debts");
  await expect(history).toBeVisible();
  await history.locator("summary").click();
  const voided = history.locator('[data-testid^="debt-"]').filter({ hasText: supplier });
  await expect(voided).toContainText(reason);
  await voided.locator('a[href^="/debts/"]').first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.getByTestId("debt-outstanding")).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
});

test("a sale and a payout each open on a page that names the kind", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "10", make: "Honda", price: "500000" });
  // Sold yesterday, with its price recorded, on the motorcycle's own page:
  // the flow the sales spec drives.
  await sellMotorcycle(page, "10");

  await page.getByTestId("sale-live").click();
  await expectRecordPage(page, /\/sales\/[0-9a-f-]+$/, /320\s?000/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/fleet");
  // Live, and the manager's to correct here.
  await expect(page.getByTestId("void-form")).toHaveCount(1);

  const payout = await addPayout(page, { partner: PARTNER.name, amount: "50000" });
  await payout.locator('a[href^="/payouts/"]').click();
  await expectRecordPage(page, /\/payouts\/[0-9a-f-]+$/, /50\s?000/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/capital");
  await expect(page.getByTestId("void-form")).toHaveCount(1);
});

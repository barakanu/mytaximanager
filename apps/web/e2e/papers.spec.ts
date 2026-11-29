import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addMotorcycle, openDisclosureContaining } from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, tooSmall } from "./support/touch";

/**
 * The papers a motorcycle rides under: recorded with their expiry, read as
 * valid, expiring or expired, and corrected with a reason.
 *
 * On a phone throughout, because the manager records a renewed insurance from
 * the insurer's counter: the badge has to be read and the form filled with a
 * thumb. Every wait is on what the server renders back, never on the form.
 */

test.use(PHONE);

/** The papers screen of a motorcycle insured before the tests, with a paper of no named kind. */
let papersPath = "";

/** Records a paper from the papers screen that is open, and waits for its row. */
async function recordPaper(
  page: Page,
  values: { kind: string; expires: string; reference?: string; label?: string },
): Promise<void> {
  const rows = page.getByTestId("papers").getByTestId("paper-row");
  const before = await rows.count();
  // Open while nothing is recorded; folded away once a paper is there.
  await openDisclosureContaining(page, "add-paper");
  const add = page.getByTestId("add-paper");
  await add.getByTestId("paper-kind").selectOption(values.kind);
  await add.getByTestId("paper-expires").fill(values.expires);
  if (values.reference) await add.getByTestId("paper-reference").fill(values.reference);
  if (values.label) await add.getByTestId("paper-label").fill(values.label);
  await add.locator('button[type="submit"]').click();
  await expect(rows).toHaveCount(before + 1);
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    const motorcycle = await addMotorcycle(page, {
      number: "42",
      make: "Haojue",
      price: "450000",
      plate: "KB 4242 A",
    });
    papersPath = `${motorcycle}/papers`;
    await page.goto(papersPath);
    await recordPaper(page, { kind: "INSURANCE", expires: businessDay(365), reference: "POL-42" });
    await recordPaper(page, {
      kind: "OTHER",
      expires: businessDay(200),
      label: "Licence de transport",
    });
  });
});

test("the manager records an insurance about to run out, then renews its term with a reason", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  const motorcyclePage = await addMotorcycle(page, {
    number: "41",
    make: "Haojue",
    price: "450000",
    plate: "KB 4141 A",
  });

  // On the road with nothing recorded: the fleet screen says so, and names it.
  await page.goto("/fleet");
  const alerts = page.getByTestId("paper-alerts");
  await expect(alerts).toBeVisible();
  await expect(alerts.getByTestId("paper-alert-link")).toHaveCount(1);
  // Never recorded, it is answered by recording it, not by taking it off the road.
  await expect(alerts.getByTestId("alert-record-insurance-41")).toHaveAttribute(
    "href",
    `${motorcyclePage}/papers`,
  );
  await expect(alerts.getByTestId("alert-immobilise-41")).toHaveCount(0);

  // The motorcycle's own page puts insurance first: dates and payment, then
  // the other papers and the way to them.
  await page.goto(motorcyclePage);
  const glance = page.getByTestId("insurance-glance");
  await expect(glance).toBeVisible();
  await expect(glance.getByTestId("insurance-start-missing")).toBeVisible();
  await expect(glance.getByTestId("insurance-payment-missing")).toBeVisible();
  await expect(page.getByTestId("papers-summary")).toBeVisible();
  await page.getByTestId("papers-summary").getByTestId("papers-link").click();
  await expect(page).toHaveURL(/\/fleet\/[0-9a-f-]+\/papers$/);

  // Nothing recorded yet: the form is already open.
  const add = page.getByTestId("add-paper");
  await expect(add).toBeVisible();
  await add.getByTestId("paper-kind").selectOption("INSURANCE");
  await add.getByTestId("paper-expires").fill(businessDay(10));
  await add.getByTestId("paper-reference").fill("POL-41");
  await add.locator('button[type="submit"]').click();

  const rows = page.getByTestId("papers").getByTestId("paper-row");
  await expect(rows).toHaveCount(1);
  const insurance = page
    .getByTestId("papers")
    .locator('[data-testid="paper-row"][data-kind="INSURANCE"]');
  await expect(insurance).toHaveCount(1);
  await expect(insurance.getByTestId("paper-status")).toHaveAttribute("data-status", "EXPIRING");

  // Renewed for a year: a correction, with its reason.
  await insurance.getByTestId("paper-edit").locator("summary").click();
  const edit = insurance.locator('[data-testid^="edit-paper-"]');
  await expect(edit).toBeVisible();
  await edit.getByTestId("paper-expires").fill(businessDay(365));
  await edit.getByTestId("change-reason").fill("renewed at the counter");
  await edit.locator('button[type="submit"]').click();
  await expect(insurance.getByTestId("paper-status")).toHaveAttribute("data-status", "VALID");

  // A paper of no named kind says what it is: the label appears with the kind.
  // The form folded itself away once a paper was there; opened again by hand.
  await openDisclosureContaining(page, "add-paper");
  await expect(add.getByTestId("paper-label")).toHaveCount(0);
  await add.getByTestId("paper-kind").selectOption("OTHER");
  await add.getByTestId("paper-label").fill("Licence de transport");
  await add.locator('button[type="submit"]').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toHaveAttribute("data-kind", "OTHER");
  await expect(rows.nth(1).getByTestId("paper-status")).toHaveAttribute("data-status", "UNKNOWN");

  // Insured: the fleet screen has nothing left to say.
  await page.goto("/fleet");
  await expect(page.getByTestId("fleet-41")).toBeVisible();
  await expect(page.getByTestId("paper-alerts")).toHaveCount(0);
});

test("the papers screen, opened out, has no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto(papersPath);
  await expect(page.getByTestId("papers").getByTestId("paper-row")).toHaveCount(2);
  await openEverything(page);
  await expect(page.locator('[data-testid^="edit-paper-"]').first()).toBeVisible();
  expect(await tooSmall(page)).toEqual([]);
});

test("a partner reads the papers and can change nothing", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto(papersPath);
  const rows = page.getByTestId("papers").getByTestId("paper-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByTestId("paper-status")).toHaveAttribute("data-status", "VALID");
  await expect(page.getByTestId("add-paper")).toHaveCount(0);
  await expect(page.getByTestId("paper-edit")).toHaveCount(0);
  await expect(page.getByTestId("change-history")).toHaveCount(0);
  expect(await tooSmall(page)).toEqual([]);
});

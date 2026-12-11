import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addDriver, openDisclosureContaining } from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, tooSmall } from "./support/touch";

/**
 * The papers a driver rides under: recorded with their expiry, read as
 * valid, expiring or expired, and corrected with a reason.
 */

test.use(PHONE);

let papersPath = "";

async function recordPaper(
  page: Page,
  values: { kind: string; expires: string; reference?: string; label?: string },
): Promise<void> {
  const rows = page.getByTestId("papers").getByTestId("paper-row");
  const before = await rows.count();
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
    const driver = await addDriver(page, { name: "Ada Lovelace" });
    papersPath = `${driver}/papers`;
    await page.goto(papersPath);
    await recordPaper(page, { kind: "LICENCE", expires: businessDay(365), reference: "B-42" });
  });
});

test("the manager records a licence about to run out, then renews its term with a reason", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  const driverPage = await addDriver(page, { name: "Emmy Noether" });

  await page.goto("/today");
  const alerts = page.getByTestId("driver-paper-alerts");
  await expect(alerts).toBeVisible();

  await page.goto(driverPage);
  const glance = page.getByTestId("licence-glance");
  await expect(glance).toBeVisible();
  await expect(glance.getByTestId("licence-start-missing")).toBeVisible();
  await glance.getByTestId("licence-record-dates").click();
  await expect(page).toHaveURL(/\/drivers\/[0-9a-f-]+\/papers\?kind=LICENCE/);

  const add = page.getByTestId("add-paper");
  await expect(add).toBeVisible();
  await add.getByTestId("paper-kind").selectOption("LICENCE");
  await add.getByTestId("paper-expires").fill(businessDay(10));
  await add.getByTestId("paper-reference").fill("B-41");
  await add.locator('button[type="submit"]').click();

  const licence = page
    .getByTestId("papers")
    .locator('[data-testid="paper-row"][data-kind="LICENCE"]');
  await expect(licence).toHaveCount(1);
  await expect(licence.getByTestId("paper-status")).toHaveAttribute("data-status", "EXPIRING");

  await licence.getByTestId("paper-edit").locator("summary").click();
  const edit = licence.locator('[data-testid^="edit-paper-"]');
  await expect(edit).toBeVisible();
  await edit.getByTestId("paper-expires").fill(businessDay(365));
  await edit.getByTestId("change-reason").fill("renewed at the counter");
  await edit.locator('button[type="submit"]').click();
  await expect(licence.getByTestId("paper-status")).toHaveAttribute("data-status", "VALID");
});

test("the papers screen, opened out, has no small targets", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto(papersPath);
  await expect(page.getByTestId("papers").getByTestId("paper-row")).toHaveCount(1);
  await openEverything(page);
  await expect(page.locator('[data-testid^="edit-paper-"]').first()).toBeVisible();
  expect(await tooSmall(page)).toEqual([]);
});

test("a partner reads the papers and can change nothing", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto(papersPath);
  const rows = page.getByTestId("papers").getByTestId("paper-row");
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId("add-paper")).toHaveCount(0);
  await expect(page.getByTestId("paper-edit")).toHaveCount(0);
  expect(await tooSmall(page)).toEqual([]);
});

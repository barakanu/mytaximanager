import { expect, test } from "./support/test";
import { MANAGER, PARTNER, PASSWORD, signIn } from "./support/accounts";
import { expectNoSeriousViolations } from "./support/axe";
import { resetDatabase } from "./support/database";
import { money } from "./support/money";
import { addContribution, addDebt, addDriver, voidOpenRecord } from "./support/records";

/**
 * Capital, debts, drivers and settings — the management loop around the
 * day-to-day entry screen. Each test records what it reads.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a partner contribution lands in the cash box", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  const row = await addContribution(page, {
    partner: PARTNER.name,
    amount: "250000",
    reference: "example-transfer-1",
  });
  await expect(row).toContainText(PARTNER.name);
});

test("a supplier debt can be opened and partly repaid", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  const row = await addDebt(page, {
    type: "SUPPLIER",
    counterparty: "Parts depot",
    amount: "80000",
    contractedOn: "2026-06-01",
  });
  // What the fleet owes is listed apart from what its drivers owe it.
  await expect(page.getByTestId("supplier-debts").getByText("Parts depot")).toBeVisible();

  // The row opens the debt's own page, which offers the repayment, the
  // correction of its details, and the way back.
  await row.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/debts");
  await expect(page.getByTestId("debt-details")).toHaveCount(1);

  const repayDisclosure = page.locator("details", {
    has: page.locator('[data-testid^="repay-debt-"]'),
  });
  await repayDisclosure.locator("summary").click();
  const repay = page.locator('[data-testid^="repay-debt-"]');
  await expect(repay).toBeVisible();
  await repay.getByTestId("repay-amount").fill("20000");
  await repay.locator('button[type="submit"]').click();

  // The figure itself, and the exact figure, never a rounded one: what is
  // still owed is what the next payment is counted against. The expected
  // string is built with the same function the page uses so the assertion
  // cannot drift with an ICU version; it is the currency and the grouping
  // that are being checked, not one spelling of them.
  const outstanding = money(60_000);
  await expect(page.getByTestId("debt-outstanding")).toContainText(outstanding);

  // The list's row says the same exact figure; the row is asked rather than
  // the section, and nothing in the section rounds it.
  await page.goto("/debts");
  await expect(row.getByText(outstanding, { exact: true })).toBeVisible();
  await expect(
    page.getByTestId("supplier-debts").getByText(money(60_000, { compact: true }), { exact: true }),
  ).toHaveCount(0);
});

test("a driver can be added to the roster", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addDriver(page, { name: "Marie Curie", joinedOn: "2026-01-10" });

  // On the roster, as a row that opens the page the form landed on.
  await page.goto("/drivers");
  await expect(page.locator('[data-testid^="driver-"]', { hasText: "Marie Curie" })).toBeVisible();
});

test("an advance names its driver, shows on the driver, and a cancelled one stays explained", async ({
  page,
}) => {
  const driver = "Irène Joliot-Curie";
  await signIn(page, MANAGER.identifier);
  await addDriver(page, { name: driver, joinedOn: "2026-01-10" });

  // An advance asks for the driver, not for the driver's name typed again.
  await page.goto("/debts/new");
  const form = page.getByTestId("add-debt");
  await form.locator('select[name="type"]').selectOption("DRIVER_LOAN");
  await expect(form.locator('input[name="counterparty"]')).toHaveCount(0);

  const row = await addDebt(page, { type: "DRIVER_LOAN", driver, amount: "15000" });
  await expect(page.getByTestId("driver-advances").getByText(driver)).toBeVisible();
  await expect(page.getByTestId("supplier-debts").getByText(driver)).toHaveCount(0);

  await page.goto("/drivers");
  await expect(
    page
      .locator('[data-testid^="driver-"]', { hasText: driver })
      .getByTestId("driver-open-advances"),
  ).toBeVisible();

  // Cancelled from its own page, with a reason.
  await page.goto("/debts");
  await row.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await voidOpenRecord(page, "given to the wrong driver");

  // Cancelled debts are history, folded away; opened, each line still says why
  // and by whom.
  await page.goto("/debts");
  const cancelled = page.getByTestId("voided-debts");
  await expect(cancelled).toBeVisible();
  await cancelled.locator("summary").click();
  await expect(cancelled.getByText("given to the wrong driver")).toBeVisible();
  await expect(cancelled.getByText(MANAGER.name)).toBeVisible();
});

test("writing an advance off asks for the password, and so does putting it back", async ({
  page,
}) => {
  const driver = "Sophie Germain";
  await signIn(page, MANAGER.identifier);
  await addDriver(page, { name: driver, joinedOn: "2026-01-10" });
  const row = await addDebt(page, { type: "DRIVER_LOAN", driver, amount: "12000" });
  await row.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);

  // A fresh sign-in vouches for nothing: the password is asked for.
  const writeOff = page.getByTestId("write-off-form");
  await writeOff.locator("summary").click();
  await writeOff.getByTestId("write-off-reason").fill("left for good");
  await writeOff.getByTestId("reauth-password").fill(PASSWORD);
  await writeOff.locator('button[type="submit"]').click();
  await expect(page.getByTestId("write-off-form")).toHaveCount(0);

  // Restoring it from the trail is the same act: typed a moment ago, the
  // password is taken as confirmed, and the form says so instead of asking.
  const history = page.getByTestId("change-history");
  await history.locator("summary").first().click();
  const event = history.getByTestId("history-event").filter({ hasText: "left for good" });
  await event.locator('[data-testid^="revert-"] summary').click();
  await expect(event.getByTestId("reauth-confirmed")).toBeVisible();
  await event.getByTestId("revert-reason").fill("he came back");
  await event.locator('button[type="submit"]').click();
  await expect(page.getByTestId("write-off-form")).toHaveCount(1);
});

test("the time zone is locked once the books hold an amount, and a change asks for the password", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  // An amount in the books, this test's own: a retry starts a new worker,
  // whose `beforeAll` empties what the tests before this one had written.
  await addContribution(page, { partner: PARTNER.name, amount: "50000", reference: "zone lock" });
  await page.goto("/settings/operation");
  await expectNoSeriousViolations(page, "/settings/operation");
  // The books hold an amount: the zone and the currency say why they are
  // locked rather than offering a field.
  const structure = page.getByTestId("operating-structure-form");
  await expect(structure.getByTestId("time-zone-fixed")).toBeVisible();
  await expect(structure.getByTestId("time-zone")).toBeDisabled();
  await expect(structure.getByTestId("currency-fixed")).toBeVisible();

  // Sent back as they stand, the terms change nothing, but the form still
  // asks for the password before the writer is reached.
  await structure.getByTestId("change-reason").fill("checked against the agreement");
  await structure.getByTestId("reauth-password").fill(PASSWORD);
  await structure.locator('button[type="submit"]').click();
  await expect(structure.getByTestId("form-acknowledgement")).toBeVisible();
});

test("a partner turns the weekly digest off, and back on", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  // The digest is a notification, so it lives with the other one.
  await page.goto("/settings/notifications");

  // Without an address there is nothing to opt out of, and the card says so
  // instead of offering a checkbox.
  await expect(page.getByTestId("digest-no-email")).toBeVisible();
  await expect(page.getByTestId("digest-opt-out")).toHaveCount(0);

  // The address is the profile's; the edit form is lazy, so it is opened first.
  await page.goto("/settings/profile");
  const editProfile = page.getByTestId("edit-profile-disclosure");
  if (await editProfile.count()) await editProfile.locator("summary").click();
  const profile = page.getByTestId("own-profile");
  await profile.getByTestId("profile-email").fill("hopper@example.com");
  await profile.getByTestId("change-reason").fill("added email for digests");
  await profile.locator('button[type="submit"]').click();
  // An address is a way to sign in, so adding one asks for the password again;
  // the field comes up with that answer, and what was typed stays.
  await profile.getByTestId("reauth-password").fill(PASSWORD);
  await expect(profile.getByTestId("profile-email")).toHaveValue("hopper@example.com");
  await profile.locator('button[type="submit"]').click();
  await expect(page.getByTestId("toast")).toBeVisible();

  await page.goto("/settings/notifications");
  await expect(page.getByTestId("digest-opt-out")).toBeVisible();

  const optOut = page.getByTestId("digest-opt-out");
  await expect(optOut).not.toBeChecked();
  await optOut.check();
  // Saved on the server: a reload shows the stored preference.
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("digest-opt-out")).toBeChecked({ timeout: 1_000 });
  }).toPass();

  await page.getByTestId("digest-opt-out").uncheck();
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("digest-opt-out")).not.toBeChecked({ timeout: 1_000 });
  }).toPass();
});

test("an account opened, withdrawn and erased asks for the password and an acknowledgement", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/accounts/new");

  // Opening an account asks for the manager's password, and lands on the
  // list with the new row in it.
  const opening = page.getByTestId("new-account");
  await opening.getByTestId("account-name").fill("Rosalind Franklin");
  await opening.getByTestId("account-username").fill("franklin");
  await opening.getByTestId("account-password").fill("a-first-password");
  await opening.getByTestId("reauth-password").fill(PASSWORD);
  await opening.locator('button[type="submit"]').click();

  await expect(page).toHaveURL(/\/settings\/accounts$/);
  const row = page.getByTestId("account-franklin");
  await expect(row).toBeVisible();

  // Everything that can be done to the account is on its own page.
  await row.locator("a").click();
  await expect(page).toHaveURL(/\/settings\/accounts\/[0-9a-f-]+$/);

  // Withdrawn first: only an inactive account can be erased. Two taps — the
  // first turns the button into a confirmation. The password is asked again
  // unless the opening above already stamped the step-up window.
  await page.getByTestId("ask-deactivate").click();
  const deactivate = page.getByTestId(/^deactivate-/);
  const deactivatePassword = deactivate.getByTestId("reauth-password");
  const deactivateConfirmed = deactivate.getByTestId("reauth-confirmed");
  await expect(deactivatePassword.or(deactivateConfirmed)).toBeVisible();
  if (await deactivatePassword.isVisible()) {
    await deactivatePassword.fill(PASSWORD);
  }
  await deactivate.locator('button[type="submit"]').click();
  // The erasure sits in a danger zone that renders its form once opened.
  const erase = page.locator('[data-testid^="erase-account-"][data-testid$="-zone"]');
  await expect(erase).toHaveCount(1);
  await erase.locator("summary").click();
  await expect(erase.locator("form")).toBeVisible();

  // Within five minutes of the password, it is not asked again; the
  // acknowledgement is, and the submit stays shut without it.
  await expect(erase.getByTestId("reauth-confirmed")).toBeVisible();
  await expect(erase.locator('button[type="submit"]')).toBeDisabled();
  await erase.getByTestId("erase-confirm").check();
  await erase.locator('button[type="submit"]').click();

  // Re-rendered as an erased account: the name is gone from its page and
  // from the list.
  await expect(page.getByRole("main").getByText("Rosalind Franklin")).toHaveCount(0);
  await page.goto("/settings/accounts");
  await expect(page.getByTestId(/^account-/).filter({ hasText: "Rosalind Franklin" })).toHaveCount(
    0,
  );
});

test("operating defaults for new motorcycles can be saved", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/operation");

  // The defaults describe the deployment, not its books: a reset of the books
  // keeps them. So they are read first, changed from what they are, and put
  // back at the end, and no other spec reads a default this one left behind.
  const defaults = page.locator("form").filter({ has: page.getByTestId("default-daily-target") });
  const target = defaults.getByTestId("default-daily-target");
  const share = defaults.getByTestId("default-maintenance-share");
  const saved = { target: await target.inputValue(), share: await share.inputValue() };
  const raised = String(Number(saved.target) + 500);

  const save = async (values: { target: string; share: string }, reason: string) => {
    await target.fill(values.target);
    await share.fill(values.share);
    await defaults.getByTestId("change-reason").fill(reason);
    await defaults.locator('button[type="submit"]').click();
    await expect(page.getByTestId("default-daily-target")).toHaveValue(values.target);
  };

  await save({ target: raised, share: saved.share }, "new season targets");
  await page.getByTestId("change-history").locator("summary").click();
  await expect(page.getByTestId("change-history").getByText("new season targets")).toBeVisible();

  await save(saved, "back to the usual targets");
});

test("the activity journal lists a sign-in and an opening, with where each came from", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  // The browser reports a screen once it shows it. Waited for, so the journal
  // read next holds this opening; newer than the sign-in, it lists above it.
  const reported = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/page-view") &&
      response.request().postDataJSON()?.path === "/settings/activity",
  );
  await page.goto("/settings/activity");
  await reported;
  await page.reload();
  await expect(page.getByTestId("activity-journal")).toBeVisible();

  const rows = page.getByTestId("activity-event");
  // Case-sensitive: a sign-out, "Déconnexion", is not a connection.
  const connection = rows.filter({ hasText: /Connexion/, hasNotText: "refusée" }).first();
  await expect(connection).toContainText("Gérant");
  await expect(connection).toContainText("Chrome");
  // The opening names the page, not a generic "screen", and carries the device.
  const opening = rows.filter({ hasText: "Consultation — Actes" }).first();
  await expect(opening).toContainText("Gérant");
  await expect(opening).toContainText("Chrome");

  // Access is the door: the same opening is not under it. Fleet is offered.
  await expect(page.locator('a[href="/settings/activity?scope=fleet"]')).toBeVisible();
  await page.getByRole("link", { name: "Accès", exact: true }).click();
  await expect(page.getByTestId("activity-event").filter({ hasText: "Consultation" })).toHaveCount(
    0,
  );
  await expect(
    page.getByTestId("activity-event").filter({ hasText: /Connexion/, hasNotText: "refusée" }),
  ).not.toHaveCount(0);
});

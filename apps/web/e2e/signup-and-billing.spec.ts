import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PASSWORD, signIn, signInAs } from "./support/accounts";
import { resetDatabase } from "./support/database";

/**
 * The commercial loop, end to end on the production server: a visitor reads
 * the offer and opens a fleet; its manager declares a payment; the platform's
 * operator confirms it in the console; the manager prints the receipt.
 *
 * The seed's manager also runs the platform, as a fresh installation's does.
 * Elements are found by name attribute, role or test id — never by wording.
 */

const BUYER = {
  fleetName: "Harbour cabs",
  name: "Hana Buyer",
  username: "hana",
  email: "hana@example.test",
  password: "correct-horse-battery-staple",
};

const REFUSED = {
  fleetName: "Quay cabs",
  name: "Quincy Refused",
  username: "quincy",
  email: "quincy@example.test",
  password: "correct-horse-battery-staple",
};

test.beforeAll(() => {
  resetDatabase();
});

/** Signs in as the buyer, whose password is their own and not the seed's. */
async function signInAsBuyer(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.locator('input[name="identifier"]').fill(BUYER.username);
  await page.locator('input[name="password"]').fill(BUYER.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
}

/** Buyer address printed on invoices; required before a payment may be declared. */
async function giveBillingAddress(page: Page): Promise<void> {
  await page.goto("/settings/fleet");
  await page.getByTestId("billing-address").fill("12 Harbour Road\nTest City");
  await page.getByTestId("fleet-profile").locator('button[type="submit"]').click();
  // Saved, not merely typed: leaving before the answer would cancel the save.
  await expect(page.getByTestId("toast")).toBeVisible();
  await expect(page.getByTestId("billing-address")).toHaveValue(/Harbour Road/);
}

test("the public site offers the trial, the plans, help and the terms", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await expect(page.getByTestId("hero-signup")).toBeVisible();
  await expect(page.getByTestId("plans")).toBeVisible();
  await expect(page.locator('[data-testid^="plan-"]')).toHaveCount(3);
  await page.goto("/pricing");
  await expect(page.getByTestId("plan-PRO")).toBeVisible();
  await page.goto("/help");
  await expect(page.getByTestId("contact")).toBeVisible();
  // The test server's operator has not said its legal texts were reviewed:
  // both pages say they are the template shipped with the software.
  await page.goto("/privacy");
  await expect(page.getByTestId("legal-template-notice")).toBeVisible();
  await page.goto("/terms");
  await expect(page.getByTestId("legal-template-notice")).toBeVisible();
  await expect(page.getByTestId("terms-operator")).toBeVisible();
  await page.getByTestId("header-signup").click();
  await expect(page).toHaveURL(/\/signup$/);
});

/** The console's details form, filled with `values` and saved. */
async function saveDetails(page: Page, values: Record<string, string>): Promise<void> {
  await page.goto("/admin/profile");
  const form = page.getByTestId("platform-profile");
  for (const [field, value] of Object.entries(values)) {
    await form.getByTestId(`profile-${field}`).fill(value);
  }
  const password = form.getByTestId("reauth-password");
  if (await password.count()) await password.fill(PASSWORD);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("toast")).toBeVisible();
}

const DETAILS = {
  paymentMobileMoney: "Wave · +000 00 00 00 · Platform",
  supportWhatsapp: "+000 11 22 33",
  notifyEmail: "ops@example.test",
  legalName: "Platform SARL",
  legalAddress: "1 Road, City",
  legalEmail: "legal@example.test",
};

test("the operator writes how fleets pay and whom they reach, and every fleet reads it", async ({
  page,
}) => {
  // The seed's manager runs the platform. Settings outlive a reset, so the
  // test empties them again at the end, and starts by writing them.
  await signIn(page, MANAGER.identifier);
  await saveDetails(page, DETAILS);

  await page.goto("/admin");
  await expect(page.getByTestId("platform-readiness")).toHaveCount(0);
  await page.goto("/billing");
  await expect(page.getByTestId("how-to-pay")).toContainText(DETAILS.paymentMobileMoney);
  await page.goto("/help");
  await expect(page.getByTestId("contact").locator('a[href^="https://wa.me/"]')).toHaveAttribute(
    "href",
    "https://wa.me/000112233",
  );
  await page.goto("/terms");
  await expect(page.getByTestId("terms-operator")).toContainText(DETAILS.legalName);

  // Emptied, the platform says again what a fleet cannot find.
  await saveDetails(page, Object.fromEntries(Object.keys(DETAILS).map((field) => [field, ""])));
  await page.goto("/admin");
  await expect(page.getByTestId("platform-readiness")).toBeVisible();
});

test("a visitor opens a fleet, declares a payment, and prints the receipt once it is confirmed", async ({
  page,
}) => {
  await page.context().clearCookies();
  await page.goto("/signup");
  await page.locator('input[name="fleetName"]').fill(BUYER.fleetName);
  await page.locator('input[name="contactPhone"]').fill("+000 00 00 00");
  await page.locator('input[name="name"]').fill(BUYER.name);
  await page.locator('input[name="email"]').fill(BUYER.email);
  await page.locator('input[name="username"]').fill(BUYER.username);
  await page.locator('input[name="password"]').fill(BUYER.password);
  await page.locator('input[name="acceptTerms"]').check();
  await page.locator('button[type="submit"]').click();

  await expect(page).toHaveURL(/\/settings\/setup$/);
  await expect(page.getByTestId("fleet-setup")).toBeVisible();
  await expect(
    page.getByTestId("rail-fleet").or(page.getByTestId("avatar-fleet")).first(),
  ).toContainText(BUYER.fleetName);

  await page.goto("/billing");
  await expect(page.getByTestId("need-billing-address")).toBeVisible();
  await giveBillingAddress(page);
  await page.goto("/billing");
  const reference = (await page.getByTestId("fleet-reference").textContent())?.trim() ?? "";
  expect(reference).toMatch(/^MT-[2-9A-HJKMNP-TV-Z]{6}$/);
  await expect(page.getByTestId("plan")).toBeVisible();
  await page.getByTestId("payment-reference").fill("TX-778");
  await page.getByTestId("declare-payment").locator('button[type="submit"]').click();
  await expect(page.getByTestId("payment-DECLARED")).toBeVisible();

  // The operator finds it in the console and confirms it.
  await signInAs(page, MANAGER.identifier);
  await page.goto("/admin");
  const declared = page.getByTestId("declared-payments");
  await expect(declared).toContainText(reference);
  await declared.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/admin\/fleets\//);
  const fleetUrl = page.url();
  await page.locator('[data-testid^="confirm-payment-"] button[type="submit"]').click();
  await expect(page.getByTestId("fleet-payments")).toContainText(/FAC-\d{4}-\d{4}/);
  const exported = await page.request.get("/admin/payments/export");
  expect(exported.status()).toBe(200);
  expect(await exported.text()).toMatch(/FAC-\d{4}-\d{4}/);

  // The manager reads it confirmed, and opens the invoice.
  await signInAsBuyer(page);
  await page.goto("/billing");
  await expect(page.getByTestId("payment-CONFIRMED")).toBeVisible();
  await page.getByTestId("payment-CONFIRMED").getByRole("link").click();
  await expect(page.getByTestId("receipt")).toContainText(/FAC-\d{4}-\d{4}/);
  await expect(page.getByTestId("receipt")).toContainText(reference);

  // A confirmed invoice voided from the console leaves a credit note.
  await signInAs(page, MANAGER.identifier);
  await page.goto(fleetUrl);
  await page.locator('details:has([data-testid^="void-payment-"]) > summary').click();
  const voidForm = page.locator('[data-testid^="void-payment-"]');
  await voidForm.locator('input[name="note"]').fill("Counted twice");
  await voidForm.locator('button[type="submit"]').click();
  await expect(page.getByTestId("fleet-payments")).toContainText(/AVO-\d{4}-\d{4}/);
  expect(await (await page.request.get("/admin/payments/export")).text()).toMatch(
    /AVO-\d{4}-\d{4}/,
  );

  await signInAsBuyer(page);
  await page.goto("/billing");
  await expect(page.getByTestId("payment-VOIDED")).toBeVisible();
  await page.getByTestId("payment-VOIDED").getByRole("link").click();
  await expect(page.getByTestId("receipt")).toContainText(/AVO-\d{4}-\d{4}/);
});

test("a declared payment the operator cannot find is turned down with a reason", async ({
  page,
}) => {
  await page.context().clearCookies();
  await page.goto("/signup");
  await page.locator('input[name="fleetName"]').fill(REFUSED.fleetName);
  await page.locator('input[name="name"]').fill(REFUSED.name);
  await page.locator('input[name="email"]').fill(REFUSED.email);
  await page.locator('input[name="username"]').fill(REFUSED.username);
  await page.locator('input[name="password"]').fill(REFUSED.password);
  await page.locator('input[name="acceptTerms"]').check();
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/settings\/setup$/);

  // Opening capital from setup: the founder is a managing partner.
  await page.goto("/capital/contributions/new?from=setup");
  await expect(page.getByTestId("add-contribution")).toBeVisible();
  await page.locator('input[name="amount"]').fill("250000");
  await page.getByTestId("add-contribution").locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/settings\/setup$/);
  await expect(
    page.getByTestId("fleet-setup-extras").locator('[data-step="capital"][data-done="true"]'),
  ).toBeVisible();

  await giveBillingAddress(page);
  await page.goto("/billing");
  const reference = (await page.getByTestId("fleet-reference").textContent())?.trim() ?? "";
  await page.getByTestId("payment-reference").fill("TX-MISSING");
  await page.getByTestId("declare-payment").locator('button[type="submit"]').click();
  await expect(page.getByTestId("payment-DECLARED")).toBeVisible();

  await signInAs(page, MANAGER.identifier);
  await page.goto("/admin");
  const declared = page.getByTestId("declared-payments");
  await expect(declared).toContainText(reference);
  await declared.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/admin\/fleets\//);
  await page.locator('details:has([data-testid^="reject-payment-"]) > summary').click();
  const rejectForm = page.locator('[data-testid^="reject-payment-"]');
  await rejectForm.locator('input[name="note"]').fill("No transfer with this reference");
  await rejectForm.locator('button[type="submit"]').click();
  await expect(page.getByTestId("fleet-payments")).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.locator('input[name="identifier"]').fill(REFUSED.username);
  await page.locator('input[name="password"]').fill(REFUSED.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
  await page.goto("/billing");
  await expect(page.getByTestId("payment-REJECTED")).toBeVisible();
  await expect(page.getByTestId("payment-REJECTED")).toContainText(
    "No transfer with this reference",
  );
});

test("the console is a page that does not exist for anyone but an operator", async ({ page }) => {
  await signInAsBuyer(page);
  const response = await page.goto("/admin");
  expect(response?.status()).toBe(404);
});

test("a manager invites a partner by link, and the partner joins with an account of their own", async ({
  page,
  browser,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/accounts");
  await page.getByTestId("invite-someone").click();
  await expect(page).toHaveURL(/\/settings\/accounts\/invite$/);
  // Evenings by default; this test still seats a partner on purpose.
  await expect(page.getByTestId("invite-role")).toHaveValue("MANAGER");
  await page.locator('select[name="role"]').selectOption("PARTNER");
  await page.getByTestId("invite").locator('button[type="submit"]').click();
  const link =
    (await page.getByTestId("invite-link").locator(".font-mono").textContent())?.trim() ?? "";
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  await expect(page.getByTestId("pending-invitations")).toBeVisible();

  const guest = await browser.newContext({ baseURL: new URL(link).origin });
  const visitor = await guest.newPage();
  await visitor.goto(new URL(link).pathname);
  await visitor.locator('input[name="name"]').fill("Rosalind Franklin");
  await visitor.locator('input[name="username"]').fill("franklin");
  await visitor.locator('input[name="password"]').fill("double-helix-photograph-51");
  await visitor.getByTestId("join-new").locator('button[type="submit"]').click();
  await expect(visitor).toHaveURL(/\/dashboard$/);
  await expect(visitor.getByTestId("avatar-fleet").first()).toBeAttached();

  // Used once: the link now says so.
  await visitor.context().clearCookies();
  await visitor.goto(new URL(link).pathname);
  await expect(visitor.getByTestId("invitation-closed")).toBeVisible();
  await guest.close();
});

test("a forgotten password leads to a link, or says whom to ask where no mail is sent", async ({
  page,
}) => {
  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.getByTestId("forgot-password-link").click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  // The suite's servers send no mail: the page says so instead of promising a link.
  const unavailable = page.getByTestId("reset-unavailable");
  if (await unavailable.isVisible()) {
    await expect(page.getByTestId("forgot-password")).toHaveCount(0);
  } else {
    await page.locator('input[name="identifier"]').fill("nobody-by-this-name");
    await page.getByTestId("forgot-password").locator('button[type="submit"]').click();
    await expect(page.getByTestId("reset-sent")).toBeVisible();
  }
  await page.goto("/reset-password/not-a-real-link-at-all-0000000000000000");
  await expect(page.getByTestId("reset-expired")).toBeVisible();
});

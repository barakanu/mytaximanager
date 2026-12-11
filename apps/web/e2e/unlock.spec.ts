import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PASSWORD, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { openDisclosureContaining } from "./support/records";

/** Signing back in with four digits. */

const PIN = "4821";

/**
 * A code that is wrong but well formed. A repeated digit ("0000") is refused by
 * validation before an attempt is ever reserved, so it would never lock anyone
 * out.
 */
const WRONG_PIN = "1357";

/** More wrong codes than the device is allowed before it goes back to the password. */
const MOST_WRONG_CODES = 12;

test.beforeAll(() => {
  // Seeds, so the suite stands on its own whatever ran before it: the
  // integration tests empty the accounts table.
  resetDatabase();
});

/**
 * Gives the password when a form asks for it again: a step-up taken within
 * the last few minutes leaves the field out, and the act goes through as is.
 */
async function confirmIfAsked(form: Locator): Promise<void> {
  const password = form.getByTestId("reauth-password");
  if (await password.count()) await password.fill(PASSWORD);
}

/** Takes the code away again, from the settings screen. */
async function removeUnlockCode(page: Page): Promise<void> {
  await page.goto("/settings/security");
  const remove = page.locator("form", { has: page.getByTestId("remove-pin") });
  await confirmIfAsked(remove);
  await page.getByTestId("remove-pin").click();
  await expect(page.getByTestId("remove-pin")).toHaveCount(0);
}

/** Sets the code from the settings screen, which also trusts this browser. */
async function setUnlockCode(page: Page): Promise<void> {
  await page.goto("/settings/security");
  // Closed at rest, even with no code yet.
  await openDisclosureContaining(page, "unlock-code");
  await confirmIfAsked(page.getByTestId("unlock-code"));
  await page.getByTestId("pin-new").fill(PIN);
  await page.getByTestId("pin-confirm").fill(PIN);
  await page.getByTestId("unlock-code").locator('button[type="submit"]').click();
  await expect(page.getByTestId("remove-pin")).toBeVisible();
}

test("a code set once opens the app on the same device afterwards", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // Nothing to say about signing out while this browser holds no code.
  await expect(page.getByTestId("sign-out-hint")).toHaveCount(0);

  await setUnlockCode(page);
  // Now there is: the kept day's page goes, the code stays.
  await expect(page.getByTestId("sign-out-hint").first()).toBeAttached();

  // Signing out leaves the device marker: that is what the code is for.
  await page.getByTestId("sign-out").first().click();
  await expect(page).toHaveURL(/sign-in/);

  // The password form has given way to the code, and the screen says whose.
  await expect(page.getByTestId("pin")).toBeVisible();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  await expect(page.getByTestId("sign-in-subtitle")).toContainText(MANAGER.name);

  // A wrong code is refused and says nothing about why. (Inside `main`: the
  // router's own route announcer is an alert too.)
  await page.getByTestId("pin").fill(WRONG_PIN);
  await page.getByTestId("unlock").click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();

  // The refused code is emptied, on purpose. Typing before that lands would
  // submit an empty field, which the browser refuses without a word.
  await expect(page.getByTestId("pin")).toHaveValue("");
  await page.getByTestId("pin").fill(PIN);
  await page.getByTestId("unlock").click();
  await expect(page).not.toHaveURL(/sign-in/);

  // And it can be put back the way it was.
  await removeUnlockCode(page);

  await page.getByTestId("sign-out").first().click();
  await expect(page).toHaveURL(/sign-in/);
  await expect(page.locator('input[name="password"]')).toBeVisible();
});

test("asking for the password form leaves the device trusted; forgetting it does not", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await setUnlockCode(page);
  await page.getByTestId("sign-out").first().click();
  await expect(page.getByTestId("pin")).toBeVisible();

  // "Use my password" is a way to the password form, and nothing more.
  await page.getByTestId("use-password").click();
  await expect(page).toHaveURL(/sign-in\?password=1/);
  await expect(page.locator('input[name="password"]')).toBeVisible();
  // Back at the door, the code is still offered: the device was not forgotten.
  await page.goto("/sign-in");
  await expect(page.getByTestId("pin")).toBeVisible();

  // "Forget this device" is the one that removes the code from this browser.
  await page.getByTestId("forget-device").click();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await page.goto("/sign-in");
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page.getByTestId("pin")).toHaveCount(0);

  // The code itself still stands on the account; put it away for the next test.
  await signIn(page, MANAGER.identifier);
  await removeUnlockCode(page);
});

test("too many wrong codes send the device to the password form, and say so there", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await setUnlockCode(page);
  await page.getByTestId("sign-out").first().click();
  await expect(page.getByTestId("pin")).toBeVisible();

  const pin = page.getByTestId("pin");
  const password = page.locator('input[name="password"]');
  for (let attempt = 0; attempt < MOST_WRONG_CODES; attempt += 1) {
    if ((await pin.count()) === 0) break;
    await pin.fill(WRONG_PIN);
    await page.getByTestId("unlock").click();
    // Each answer has landed before the next code is typed: a refusal empties
    // the field, the lockout replaces the form with the (empty) password one.
    // Typing before that would race the emptying and submit a blank field,
    // which the browser refuses without a word — and without a request.
    await expect(pin.or(password)).toHaveValue("");
  }

  // On the password form, with a warning that is not a "signed out" pleasantry.
  await expect(page).toHaveURL(/sign-in\?password=1&notice=pinLockedOut/);
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toBeVisible();
  await expect(page.getByTestId("pin")).toHaveCount(0);

  // The password still opens the account, and the code is put away.
  await page.locator('input[name="identifier"]').fill(MANAGER.identifier);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/sign-in/);
  await removeUnlockCode(page);
});

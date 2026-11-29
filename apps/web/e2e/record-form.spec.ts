import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn } from "./support/accounts";
import { lastWorkingDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";

/**
 * A form that has just saved is still a form.
 *
 * The success handling of a server-action form used to run on every render
 * rather than once per answer. A form whose handler re-renders — the
 * contribution and adjustment forms mint a fresh mutation id — then looped for
 * as long as the page stayed open: it reset itself continuously, wiping what
 * was typed into it next, and the page's next action never showed its result.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a saved contribution form keeps its next entry, and its next save lands", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/capital/contributions/new");
  const form = page.getByTestId("add-contribution");
  await form.locator('select[name="partnerId"]').selectOption({ label: PARTNER.name });
  await form.locator('input[name="amount"]').fill("40000");
  await form.locator('input[name="reference"]').fill("example-transfer-first");
  await form.locator('button[type="submit"]').click();
  const acknowledgement = form.getByTestId("form-acknowledgement");
  await expect(acknowledgement).not.toBeEmpty();

  // One new mutation id for the next entry, not a new one every render.
  const mutationId = form.locator('input[name="clientMutationId"]');
  const settled = await mutationId.inputValue();

  // What is typed next stays typed.
  await form.locator('input[name="reference"]').fill("example-transfer-second");

  // The acknowledgement withdraws itself, which re-renders the form: a form
  // that reset itself on every render would have lost both the id and the
  // typing by then, so this is where they are read — after a render the form
  // itself caused, not after a sleep that hoped some happened.
  await expect(acknowledgement).toBeEmpty({ timeout: 10_000 });
  await expect(mutationId).toHaveValue(settled);
  await expect(form.locator('input[name="reference"]')).toHaveValue("example-transfer-second");

  // And the next save lands, as its own entry, under its own id.
  await form.locator('select[name="partnerId"]').selectOption({ label: PARTNER.name });
  await form.locator('input[name="amount"]').fill("41000");
  await form.locator('button[type="submit"]').click();
  await expect(acknowledgement).not.toBeEmpty();
  await expect(mutationId).not.toHaveValue(settled);

  await page.goto("/capital");
  const rows = page.getByTestId("contributions").locator("li");
  await expect(rows.filter({ hasText: "example-transfer-first" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "example-transfer-second" })).toHaveCount(1);
});

test("a form sent with no network says so and keeps what was typed", async ({ page, context }) => {
  await signIn(page, MANAGER.identifier);
  // The adjustment has a page of its own, reached from the cash book's header.
  await page.goto("/cashbook/adjustments/new");
  await page.getByTestId("adjustment-amount").fill("1200");
  await page.getByTestId("adjustment-direction").selectOption("OUT");
  await page.getByTestId("adjustment-reason").fill("coins missing, counted twice");
  const form = page.locator("form").filter({ has: page.getByTestId("adjustment-reason") });

  await context.setOffline(true);
  await form.locator('button[type="submit"]').click();

  // Said inside the form, beside the fields still holding what was typed —
  // not the whole screen replaced by an error, and the navigation still there.
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("app-error")).toHaveCount(0);
  await expect(page.getByTestId("sync-offline")).toBeVisible();
  await expect(page.getByTestId("adjustment-amount")).toHaveValue("1200");
  await expect(page.getByTestId("adjustment-reason")).toHaveValue("coins missing, counted twice");

  // The network back, the same tap sends it.
  await context.setOffline(false);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("toast")).toBeVisible();
  await page.goto("/cashbook");
  await expect(page.getByTestId("journal").getByText("coins missing, counted twice")).toBeVisible();
});

/**
 * A redirect thrown by the action would not do here: Next's router follows the
 * redirect an action throws even though the form catches the rejection, and the
 * sign-in screen replaces the form before its alert is painted. So an action
 * bound to a form answers a lapsed session as a state (`userForAction` in
 * `lib/session.ts`), and this is what that answer looks like.
 */
test("a form whose session lapsed keeps what was typed and offers to sign in", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/cashbook/adjustments/new");
  await page.getByTestId("adjustment-amount").fill("800");
  await page.getByTestId("adjustment-reason").fill("session lapsed mid-entry");
  const form = page.locator("form").filter({ has: page.getByTestId("adjustment-reason") });

  // The session ends under the open form — signed out from another device,
  // or simply expired — and the tap that follows finds none.
  await context.clearCookies();
  await form.locator('button[type="submit"]').click();

  // Answered inside the form, with a way to sign in beside the fields that
  // still hold what was typed — not by the sign-in screen taking their place.
  const alert = form.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("link")).toHaveAttribute("href", "/sign-in");
  await expect(page).toHaveURL(/\/cashbook/);
  await expect(page.getByTestId("adjustment-amount")).toHaveValue("800");
  await expect(page.getByTestId("adjustment-reason")).toHaveValue("session lapsed mid-entry");
});

test("an expense form cannot be typed in before it is live, and records what is typed once it is", async ({
  page,
}) => {
  const day = lastWorkingDay();
  await signIn(page, MANAGER.identifier);

  // A slow connection: the page arrives, its scripts do not yet. What is on
  // screen is the server's HTML. Typed into, its date used to go back to
  // today once the scripts took over, and the expense went on the wrong day.
  let arrive = (): void => undefined;
  const late = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await late;
    await route.continue();
  });
  await page.goto("/expenses/new", { waitUntil: "commit" });
  const form = page.getByTestId("add-expense");
  const date = form.locator('input[type="date"]');

  // The form is on screen and held still: its fields and its button.
  await expect(date).toBeVisible();
  await expect(date).toBeDisabled();
  await expect(form.locator('button[type="submit"]')).toBeDisabled();
  await expect(form.getByTestId("live-fields")).toHaveAttribute("inert");

  // Typing waits for the form rather than landing in the server's HTML.
  const typed = date.fill(day);
  arrive();
  await typed;
  await expect(form.getByTestId("live-fields")).not.toHaveAttribute("inert");
  await form.locator('select[name="category"]').selectOption("REPAIR");
  await form.locator('input[name="amount"]').fill("1800");
  await form.locator('input[name="description"]').fill("Brake pads, slow connection");
  await expect(date).toHaveValue(day);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  await page.goto(`/expenses?from=${day}&to=${day}`);
  const row = page.getByTestId("expense-list").locator("li").filter({
    hasText: "Brake pads, slow connection",
  });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("800");
});

test("a count refused on books that moved shows the books it was judged against", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/cashbook/counts/new");
  const form = page.getByTestId("cash-count-form");
  await expect(form.getByTestId("live-fields")).not.toHaveAttribute("inert");
  const books = page.getByTestId("count-books");
  const counted = form.getByTestId("count-counted");
  const shown = await books.innerText();

  // The books move under the open form: a float put in from another tab.
  const other = await context.newPage();
  await other.goto("/cashbook/adjustments/new");
  await other.getByTestId("adjustment-amount").fill("700");
  await other.getByTestId("adjustment-direction").selectOption("IN");
  await other.getByTestId("adjustment-reason").fill("float put in while counting");
  await other
    .locator("form")
    .filter({ has: other.getByTestId("adjustment-reason") })
    .locator('button[type="submit"]')
    .click();
  await expect(other.getByTestId("toast")).toBeVisible();
  await other.close();

  // The figure the form still shows, typed back with no reason. It is asked
  // for one — beside the books the count was judged against, not beside the
  // figure that was just typed — and what was typed stays typed.
  const typed = shown.replace(/\D/g, "");
  await counted.fill(typed);
  await form.locator('button[type="submit"]').click();
  await expect(form.locator('input[name="note"]')).toHaveAttribute("aria-invalid", "true");
  await expect(books).not.toHaveText(shown);
  await expect(counted).toHaveValue(typed);

  // Counted against the figure now shown, the drawer matches and the count
  // opens on its own page (refresh finds the live count).
  await counted.fill((await books.innerText()).replace(/\D/g, ""));
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/cash-counts\/[0-9a-f-]{36}$/);
});

test("a cash count typed with no network waits on the phone and lands once", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  // The maintenance fund: the test before this one left today's count of the
  // cash on the books, and a second count of the same drawer opens that one.
  const newCount = "/cashbook/counts/new?account=MAINTENANCE_FUND";
  await page.goto(newCount);
  const form = page.getByTestId("cash-count-form");
  await expect(form.getByTestId("live-fields")).not.toHaveAttribute("inert");
  // The tests before this one may leave the fund below zero, which no drawer
  // can hold: the count says why it differs, whatever the books read.
  await form.getByTestId("count-counted").fill("0");
  await form.getByTestId("count-note").fill("evening count");

  await context.setOffline(true);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();
  await expect(page.getByTestId("sync-offline")).toBeVisible();

  await context.setOffline(false);
  await expectDeviceQueueEmpty(page);
  // The live count is already on the books: opening a new one for the same
  // account and day opens that count.
  await page.goto(newCount);
  await expect(page).toHaveURL(/\/cash-counts\/[0-9a-f-]{36}$/);
});

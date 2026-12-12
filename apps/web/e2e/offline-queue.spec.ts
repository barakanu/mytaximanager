import { type Page, type Route } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { addMotorcycle } from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * The on-device queue, in a real browser with its network switched off.
 *
 * Everything else in the suite runs online, so nothing else would notice if an
 * entry typed at a pump with no signal never reached the books, or if a refused
 * one could only be thrown away. Each test records what it sends.
 */

test.describe.configure({ timeout: 60_000 });

test.beforeAll(() => {
  resetDatabase();
});

async function recordQuickExpense(page: Page, amount: string, description: string) {
  await page.getByTestId("quick-expense").click();
  await page.getByTestId("quick-expense-amount").fill(amount);
  await page.getByTestId("quick-expense-category").selectOption("FUEL");
  await page.getByTestId("quick-expense-description").fill(description);
  await page.getByTestId("quick-expense-save").click();
  // Closed again once it is saved, on the device or on the server.
  await expect(page.getByTestId("quick-expense")).toBeVisible();
}

/**
 * Waits until the page can record with no network: hydrated, with the queue's
 * owner named (the sync indicator says so), and the service worker active.
 * What "the network went quiet" used to stand in for, stated.
 */
async function readyToRecord(page: Page): Promise<void> {
  await expect(page.getByTestId("sync-online")).toBeAttached();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
}

/**
 * A stand-in for `/api/sync`, for a test that needs the server to answer
 * otherwise: down, refusing, or silent. It lets every request through to the
 * real server until told what to answer.
 *
 * Installed before the page is loaded, and so before its service worker takes
 * control of it. The worker lets every write through to the network, and
 * Chromium does not always put that fall-back request through a route added
 * once the worker controls the page: the request went straight to the real
 * server, and a test that meant the server to be down watched the entry land
 * (four runs in forty under load, with the route added after loading; none in
 * thirty with it installed first).
 */
async function stageSync(page: Page) {
  let answer: ((route: Route) => Promise<void>) | null = null;
  await page.route("**/api/sync", (route) => (answer ? answer(route) : route.continue()));
  return {
    /** Every request is answered by `respond` from now on. */
    answer(respond: (route: Route) => Promise<void>): void {
      answer = respond;
    },
    /** The server is down: every request fails with a 503. */
    down(): void {
      answer = (route) => route.fulfill({ status: 503 });
    },
    /** Every operation is refused with `messageKey` and its parameters. */
    refuse(messageKey: string, params: Record<string, string | number>): void {
      answer = async (route) => {
        const { operations } = route.request().postDataJSON() as {
          operations: { payload: { clientMutationId: string } }[];
        };
        await route.fulfill({
          json: {
            results: operations.map((operation) => ({
              clientMutationId: operation.payload.clientMutationId,
              status: "rejected",
              messageKey,
              params,
            })),
          },
        });
      };
    },
    /** The real server answers again. */
    back(): void {
      answer = null;
    },
  };
}

test("an expense recorded with no network lands once the network returns", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  await context.setOffline(true);
  await expect(page.getByTestId("sync-offline")).toBeVisible();
  await recordQuickExpense(page, "1800", "Fuel, no signal");
  // Listed where it was typed, so nobody types it again.
  await expect(page.getByTestId("on-this-device-item")).toContainText("Fuel, no signal");

  await context.setOffline(false);
  await expect(page.getByTestId("sync-synced")).toBeVisible();
  await expect(page.getByTestId("on-this-device")).toHaveCount(0);

  await page.goto("/expenses");
  await expect(page.getByTestId("expense-list").getByText("Fuel, no signal")).toBeVisible();
});

test("an entry whose request never comes back is still on the device after leaving the page", async ({
  page,
}) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  // A request the network swallows: the phone locked, the connection gone
  // quiet. Nothing answers, and the page is left before anything could.
  sync.answer(() => new Promise<void>(() => undefined));
  const sent = page.waitForRequest("**/api/sync");
  await page.getByTestId("quick-expense").click();
  await page.getByTestId("quick-expense-amount").fill("2200");
  await page.getByTestId("quick-expense-description").fill("Oil, request swallowed");
  await page.getByTestId("quick-expense-save").click();
  await sent;

  await page.goto("/expenses");
  await expect(page.getByTestId("on-this-device-item")).toContainText("Oil, request swallowed");
  await expect(page.getByTestId("expense-list").getByText("Oil, request swallowed")).toHaveCount(0);

  // The network comes back: the entry goes up from the device, and once.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  // Removing the route lets the swallowed request through, so now and then it
  // reaches the server and is answered while this reload is on its way: the
  // page being left takes the entry off the device, and the reloaded page was
  // rendered before the write. That page reads the server again
  // (`settled-at.ts`); it used not to, and this line failed one run in ten.
  await expect(page.getByTestId("expense-list").getByText("Oil, request swallowed")).toHaveCount(1);
  await expect(page.getByTestId("on-this-device")).toHaveCount(0);
});

test("a refused entry says why, can be sent again once put right, or let go", async ({
  page,
  context,
}) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  await context.setOffline(true);
  await recordQuickExpense(page, "900", "Oil, sent again");
  await recordQuickExpense(page, "700", "Oil, let go");

  // The server refuses both on reconnection. The refusal is staged: what is
  // under test is what the device does with one.
  sync.refuse("validation.notInService", { number: 7 });
  await context.setOffline(false);

  const refused = page.getByTestId("sync-rejected");
  await expect(refused).toBeVisible();
  await refused.locator("summary").click();
  await expect(refused.getByTestId("rejected-reason")).toHaveCount(2);
  await expect(refused.getByTestId("rejected-reason").first()).toContainText("7");
  // A refusal about service dates offers the way to the screen that sets them.
  await expect(refused.getByTestId("fix-open-fleet")).toHaveCount(2);

  // Whatever blocked it has been put right on the server.
  sync.back();

  // Letting one go asks twice.
  // A refused row names the entry by kind, amount and day, not description.
  const letGo = refused.locator("li").filter({ hasText: "700" });
  await letGo.getByTestId("discard-rejected").click();
  await expect(refused.getByTestId("rejected-reason")).toHaveCount(2);
  await letGo.getByTestId("discard-rejected").click();
  await expect(refused.getByTestId("rejected-reason")).toHaveCount(1);

  // Cleared at once, then sent: the badge that matters is the one saying it left.
  await refused.getByTestId("retry-rejected").click();
  await expect(page.getByTestId("sync-synced")).toBeVisible();
  await expect(page.getByTestId("sync-rejected")).toHaveCount(0);

  await page.goto("/expenses");
  const table = page.getByTestId("expense-list");
  await expect(table.getByText("Oil, sent again")).toBeVisible();
  await expect(table.getByText("Oil, let go")).toHaveCount(0);
});

test("what is waiting can be seen from the header, and sent now once the server answers", async ({
  page,
}) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  // The server is down. The entry is kept, backed off, and counted — online by
  // the browser's reckoning, so the form says it is on its way, not that it
  // waits for a network.
  sync.down();
  await recordQuickExpense(page, "650", "Oil, server down");
  await expect(page.getByTestId("queued-form-saved")).toBeVisible();

  // The badge opens onto the entry itself: what it is, and how much.
  const queue = page.getByTestId("sync-queue");
  await expect(page.getByTestId("sync-pending")).toBeVisible();
  await queue.locator("summary").click();
  const item = queue.getByTestId("pending-item");
  await expect(item).toContainText("Oil, server down");
  await expect(item).toContainText("650");

  // "Send now" overrides the backoff; a server still down pushes the next
  // attempt further out, and the panel says when.
  await queue.getByTestId("send-now").click();
  await expect(queue.getByTestId("next-attempt")).toBeVisible();
  await expect(page.getByTestId("sync-pending")).toBeVisible();

  // The server is back: "send now" does not wait for the timer.
  sync.back();
  await queue.getByTestId("send-now").click();
  await expect(page.getByTestId("sync-synced")).toBeVisible();
  await expect(page.getByTestId("on-this-device")).toHaveCount(0);

  await page.goto("/expenses");
  await expect(page.getByTestId("expense-list").getByText("Oil, server down")).toBeVisible();
});

test("a refused entry says why under the list it is missing from, and can be let go there", async ({
  page,
  context,
}) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  await context.setOffline(true);
  await recordQuickExpense(page, "800", "Oil, refused below");
  sync.refuse("validation.notInService", { number: 9 });
  await context.setOffline(false);
  await expect(page.getByTestId("sync-rejected")).toBeVisible();

  // The list the entry belongs to is where the manager decides about it: the
  // reason is there, not only in the header.
  await page.goto("/expenses");
  const onDevice = page.getByTestId("on-this-device");
  const row = onDevice.getByTestId("on-this-device-item");
  await expect(row).toContainText("Oil, refused below");
  await expect(row.getByTestId("rejected-reason")).toContainText("9");

  // Letting go asks twice, and the second question can be declined.
  await row.getByTestId("discard-rejected").click();
  await row.getByTestId("discard-cancel").click();
  await expect(row.getByTestId("discard-cancel")).toHaveCount(0);
  await expect(onDevice).toHaveCount(1);

  await row.getByTestId("discard-rejected").click();
  await row.getByTestId("discard-rejected").click();
  await expect(onDevice).toHaveCount(0);
  await expect(page.getByTestId("sync-rejected")).toHaveCount(0);
  sync.back();
});

test("takings recorded offline read as on the device, then as recorded once sent", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "41", make: "Haojue", price: "500000" });
  await page.goto("/today");
  await readyToRecord(page);
  const card = page.getByTestId("motorcycle-41");

  await context.setOffline(true);
  await card.getByTestId("collect-full").click();

  // Not "recorded": nobody but this phone has it yet.
  await expect(card.getByTestId("saved-on-device")).toBeVisible();
  await expect(page.getByTestId("sync-offline")).toContainText("1");

  // Back online, the queue drains and the page catches up without a reload:
  // the server's own row brings the record's page with it.
  await context.setOffline(false);
  await expect(card.getByTestId("saved-on-device")).toHaveCount(0, {
    timeout: HELD_ENTRY_TIMEOUT,
  });
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
});

test("a refused day's takings link to the day, and say what the day already holds", async ({
  page,
}) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "45", make: "Haojue", price: "500000" });
  await page.goto("/today");
  await readyToRecord(page);
  const card = page.getByTestId("motorcycle-45");

  // The day was recorded from another phone while this one waited: the server
  // refuses the second entry and names the amount it already holds.
  sync.refuse("validation.revenueAlreadyRecorded", { number: 45, recordedAmount: 4500 });
  await card.getByTestId("collect-full").click();
  // Handed back to the card while it waits, not left in the queue.
  await expect(card.getByRole("alert")).toContainText("45", { timeout: HELD_ENTRY_TIMEOUT });
  await expect(card.getByTestId("already-recorded-amount")).toBeVisible();
  await expect(card.getByTestId("collect-full")).toBeVisible();
  sync.back();
});

test("a refusal names what it refers to and keeps what was typed", async ({ page }) => {
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "42", make: "Haojue", price: "500000" });
  await page.goto("/today");
  const card = page.getByTestId("motorcycle-42");

  sync.refuse("validation.notInService", { number: 42 });

  await card.getByTestId("record-other").click();
  // Below half the target: exactly half is an agreed half day, asked nothing.
  await card.getByTestId("amount").fill("2500");
  await card.getByTestId("reason").selectOption("RAIN");
  await card.getByTestId("save").click();

  const alert = card.getByRole("alert");
  await expect(alert).toContainText("42");
  await expect(alert).not.toContainText("validation.");
  await expect(card.getByTestId("amount")).toHaveValue("2500");

  sync.back();
});

/** Loads the day's page until the service worker controls it and has kept a copy. */
async function keepDayPage(page: Page): Promise<void> {
  await page.goto("/today");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // The first load registered the worker; this one goes through it.
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const cache = (await caches.keys()).find((name) => name.startsWith("mtm-pages-"));
        return cache ? Boolean(await (await caches.open(cache)).match("/today")) : false;
      }),
    )
    .toBe(true);
}

test("the day's page opens with no network once loaded, and what is typed there lands", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "43", make: "Haojue", price: "500000" });
  await keepDayPage(page);

  await context.setOffline(true);
  // A start with no network lands on the kept day's page.
  await page.goto("/");
  await expect(page).toHaveURL(/\/today$/);
  const card = page.getByTestId("motorcycle-43");
  await card.getByTestId("collect-full").click();
  await expect(card.getByTestId("saved-on-device")).toBeVisible();

  // Another screen says it needs the network, and offers the way back — and
  // promises the day's page only because the worker actually holds it.
  await page.goto("/cashbook");
  await expect(page.getByTestId("offline-open-today")).toBeVisible();
  await expect(page.getByTestId("offline-explanation")).toHaveAttribute("data-day-kept", "true");

  await context.setOffline(false);
  await page.goto("/today");
  // The entry was left inside its undo window when the page was: the next
  // drain waits the window out, then sends it.
  await expect(page.getByTestId("motorcycle-43").getByTestId("open-record")).toHaveCount(1, {
    timeout: HELD_ENTRY_TIMEOUT,
  });
});

test("a kept page opened on a later day records for that day, and says so", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "44", make: "Haojue", price: "500000" });
  await keepDayPage(page);

  await context.setOffline(true);
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await page.clock.install({ time: tomorrow });
  await page.goto("/today");

  await expect(page.getByTestId("day-snapshot")).toBeVisible();
  // What was recorded on the kept day does not carry over to the new one.
  await expect(page.getByTestId("motorcycle-44").getByTestId("collect-full")).toBeVisible();
});

test("a partner's day, which is only read, is not kept for a start with no network", async ({
  page,
  context,
  browser,
}, testInfo) => {
  // A motorcycle on the day, so the partner has a day to read — added from
  // another browser, so nothing the manager's session keeps is on this one.
  await asUser(browser, testInfo, MANAGER.identifier, async (manager) => {
    await addMotorcycle(manager, { number: "46", make: "Haojue", price: "500000" });
  });
  await signIn(page, PARTNER.identifier);
  await page.goto("/today");
  await expect(page.getByTestId("read-only-day")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Twice through the worker, where `keepDayPage` needs once: by the end of the
  // second load the first has long been kept, if it was going to be.
  await page.reload();
  await page.reload();
  await expect(page.getByTestId("motorcycle-46")).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const cache = (await caches.keys()).find((name) => name.startsWith("mtm-pages-"));
      return cache ? Boolean(await (await caches.open(cache)).match("/today")) : false;
    }),
  ).toBe(false);

  // Figures with nothing to say they are old are not what opens with no
  // network: the start says it needs one, and so does the day's own address.
  await context.setOffline(true);
  await page.goto("/");
  await expect(page.getByTestId("offline-open-today")).toBeVisible();
  // And the offline page does not promise a day's page it does not have.
  await expect(page.getByTestId("offline-explanation")).toHaveAttribute("data-day-kept", "false");
  await page.goto("/today");
  await expect(page.getByTestId("offline-open-today")).toBeVisible();
  await expect(page.getByTestId("read-only-day")).toHaveCount(0);
});

test("a waiting entry that has sat a full day is named in the sync panel", async ({ page }) => {
  // The sync route is staged before load so a reload cannot send the aged
  // entry to the real server — the notice is about what is still waiting.
  const sync = await stageSync(page);
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await readyToRecord(page);

  const { account } = await page.evaluate(async () => {
    const response = await fetch("/api/privacy/export?kind=user&id=self");
    if (!response.ok) throw new Error(`export answered ${response.status}`);
    return (await response.json()) as { account: { id: string } };
  });

  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some((db) => db.name === "mytaximanager"),
      ),
    )
    .toBe(true);

  // Written as the queue would have left it yesterday: still waiting, never sent.
  const dayAgo = Date.now() - 25 * 60 * 60 * 1000;
  await page.evaluate(
    ({ ownerId, queuedAt }) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("mytaximanager");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const id = crypto.randomUUID();
          const transaction = opening.result.transaction("pending", "readwrite");
          transaction.objectStore("pending").put({
            id,
            kind: "expense",
            payload: {
              clientMutationId: id,
              date: "2026-09-12",
              category: "FUEL",
              amount: 1_500,
              account: "CASH",
              description: "Aged fuel",
            },
            ownerId,
            queuedAt,
            attempts: 0,
          });
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    { ownerId: account.id, queuedAt: dayAgo },
  );
  sync.down();
  await page.reload();

  const badge = page.getByTestId("sync-queue");
  await expect(badge).toBeVisible();
  await badge.locator("summary").click();
  await expect(page.getByTestId("sync-stale-warning")).toBeVisible();
});

test("an entry recorded in another tab appears on the screen that was already open", async ({
  page,
  context,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses");
  await readyToRecord(page);
  await expect(page.getByTestId("expense-list").getByText("Oil, other tab")).toHaveCount(0);

  // The same phone, a second tab: the entry goes up from there. Nothing tells
  // the first tab's queue — it is not its entry — and its screen was rendered
  // before the entry existed. It hears that something left the device, and
  // reads the server again (`settled-at.ts`): the same second look a page gets
  // when it was asked for a moment before an entry landed.
  const other = await context.newPage();
  await other.goto("/today");
  await readyToRecord(other);
  await recordQuickExpense(other, "2300", "Oil, other tab");
  await expect(other.getByTestId("on-this-device")).toHaveCount(0);

  await expect(page.getByTestId("expense-list").getByText("Oil, other tab")).toHaveCount(1);
  await other.close();
});

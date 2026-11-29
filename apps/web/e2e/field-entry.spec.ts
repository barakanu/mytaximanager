import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn, signInAs } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { expectDeviceQueueEmpty } from "./support/device";
import { addDebt, addDriver, addMotorcycle } from "./support/records";
import { HELD_ENTRY_TIMEOUT } from "./support/timing";

/**
 * The day's screen in the manager's hand: fast, forgiving, and complete.
 *
 * A mistaken tap taken back before anything leaves the phone, the run of taps
 * that follows it, an advance collected where the driver is standing, and a
 * screen that says why it is empty.
 */

test.describe.configure({ timeout: 60_000 });

test.beforeAll(() => {
  resetDatabase();
});

test("a day with a fleet but nothing in service says so, and leads to the fleet", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/fleet/new");
  const form = page.getByTestId("add-motorcycle");
  // The service date now starts filled in; emptied on purpose here, it is a
  // motorcycle bought and not yet working.
  await expect(form.locator('input[name="enteredServiceOn"]')).not.toHaveValue("");
  await form.locator('input[name="number"]').fill("70");
  await form.locator('input[name="make"]').fill("Haojue");
  await form.locator('input[name="purchasePrice"]').fill("500000");
  await form.locator('input[name="enteredServiceOn"]').fill("");
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/fleet\/[0-9a-f-]+$/);

  await page.goto("/today");
  await expect(page.getByTestId("none-in-service")).toBeVisible();
  await page.getByTestId("none-in-service").getByRole("link").click();
  await expect(page).toHaveURL(/\/fleet$/);
});

test("a mistaken tap is taken back before it leaves the phone, and focus moves on", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "71", make: "Haojue", price: "500000" });
  await addMotorcycle(page, { number: "72", make: "Haojue", price: "500000" });

  await page.goto("/today");
  const first = page.getByTestId("motorcycle-71");
  const second = page.getByTestId("motorcycle-72");

  let sent = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/sync") && request.method() === "POST") sent += 1;
  });

  // Nobody rides these two yet: the day already counts as a loss, so collect
  // stays the one-tap button and assigning a rider sits beside it.
  await expect(first.getByTestId("collect-full")).toHaveAttribute("data-card-primary", /^(true|)$/);
  await expect(first.getByTestId("assign-driver")).toBeVisible();
  await first.getByTestId("collect-full").click();
  // The next motorcycle still to record is where the next tap goes: its own
  // one-tap button.
  await expect(second.getByTestId("collect-full")).toBeFocused();

  await page.getByTestId("undo-entry").click();
  await expect(first.getByTestId("collect-full")).toBeVisible();
  await expect(page.getByTestId("undo-bar")).toHaveCount(0);
  await expect(first.getByTestId("collect-full")).toBeFocused();

  // Nothing was sent, and nothing arrives later: a reload shows the day open.
  await page.reload();
  await expect(page.getByTestId("motorcycle-71").getByTestId("collect-full")).toBeVisible();
  await expect(page.getByTestId("motorcycle-71").getByTestId("open-record")).toHaveCount(0);
  expect(sent).toBe(0);

  // Left alone, the tap lands.
  await page.getByTestId("motorcycle-72").getByTestId("collect-full").click();
  await expect(page.getByTestId("motorcycle-72").getByTestId("open-record")).toHaveCount(1, {
    timeout: HELD_ENTRY_TIMEOUT,
  });
});

test("an advance is collected from the card of the driver who owes it", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "73", make: "Haojue", price: "500000" });

  // The driver with the motorcycle they take, in one form; their page then
  // holds a current assignment — the server's answer, not the form's own
  // notice.
  await addDriver(page, { name: "Marie Curie", joinedOn: "2026-01-10", motorcycle: "73" });
  await expect(page.getByTestId("end-assignment")).toHaveCount(1);

  const advance = await addDebt(page, {
    type: "DRIVER_LOAN",
    driver: "Marie Curie",
    amount: "15000",
  });
  await expect(advance).toBeVisible();

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-73");
  const collect = card.getByTestId("collect-advance-73");
  await collect.locator("summary").click();
  await collect.getByTestId("repay-amount").fill("5000");
  await collect.locator('button[type="submit"]').click();
  await expect(collect.getByTestId("queued-form-saved")).toBeVisible();
  await expectDeviceQueueEmpty(page);

  // Collected on its own, it reads beside the rider's day all the same.
  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-73").getByTestId("repaid-apart")).toBeVisible();

  // The collection is a repayment of the advance, listed on the advance's page.
  await page.goto("/debts");
  await advance.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.locator('a[href^="/repayments/"]')).toHaveCount(1);
});

test("takings that bring an advance back record the revenue and the repayment together", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "74", make: "Haojue", price: "500000" });
  await addDriver(page, { name: "Ada Lovelace", joinedOn: "2026-01-10", motorcycle: "74" });
  const advance = await addDebt(page, {
    type: "DRIVER_LOAN",
    driver: "Ada Lovelace",
    amount: "5000",
  });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-74");
  await card.getByTestId("record-other").click();
  // The collection form beside the card gives way to the slip's own section.
  await expect(card.getByTestId("collect-advance-74")).toHaveCount(0);
  await card.getByTestId("amount").fill("8000");
  await card.getByTestId("retention-open").click();

  // What came in above the target is proposed, and the two figures read back.
  await expect(card.getByTestId("retention-amount")).toHaveValue("2000");
  await expect(card.getByTestId("retention-read-back")).toBeVisible();
  await card.getByTestId("save").click();

  await expect(card.getByTestId("retention-recorded")).toBeVisible({
    timeout: HELD_ENTRY_TIMEOUT,
  });
  await expect(card.getByTestId("open-record")).toHaveCount(1);
  await expectDeviceQueueEmpty(page);

  // Each record names the other: the takings their repayment and its
  // advance, the repayment the takings it came with.
  await card.getByTestId("open-record").click();
  await expect(page).toHaveURL(/\/revenues\/[0-9a-f-]+$/);
  const revenueUrl = page.url();
  await expect(page.getByTestId("retention-collected")).toBeVisible();
  await page.getByTestId("retention-repayment-link").click();
  await expect(page).toHaveURL(/\/repayments\/[0-9a-f-]+$/);
  await page.getByTestId("retention-takings-link").click();
  await expect(page).toHaveURL(revenueUrl);

  // A partner reads the retention on the day, as the manager's card does.
  await signInAs(page, PARTNER.identifier);
  await page.goto("/today");
  await expect(
    page.getByTestId("day-read").getByTestId("motorcycle-74").getByTestId("retention-recorded"),
  ).toBeVisible();

  // The repayment is a record of its own, on the advance's page.
  await signInAs(page, MANAGER.identifier);
  await page.goto("/debts");
  await advance.locator("a").first().click();
  await expect(page).toHaveURL(/\/debts\/[0-9a-f-]+$/);
  await expect(page.locator('a[href^="/repayments/"]')).toHaveCount(1);
});

test("an advance brought back with the takings goes into the maintenance fund when the manager says so", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "75", make: "Haojue", price: "500000" });
  await addDriver(page, { name: "Emmy Noether", joinedOn: "2026-01-10", motorcycle: "75" });
  await addDebt(page, { type: "DRIVER_LOAN", driver: "Emmy Noether", amount: "5000" });

  await page.goto("/today");
  const card = page.getByTestId("motorcycle-75");
  await card.getByTestId("record-other").click();
  await card.getByTestId("amount").fill("8000");
  await card.getByTestId("retention-open").click();
  // The cash box it came in with, until the manager says otherwise.
  await expect(card.getByTestId("retention-account")).toHaveValue("CASH");
  await card.getByTestId("retention-account").selectOption("MAINTENANCE_FUND");
  await card.getByTestId("save").click();

  // The day says where the repayment went, held on the device and once recorded.
  await expect(card.getByTestId("retention-recorded")).toHaveAttribute(
    "data-account",
    "MAINTENANCE_FUND",
  );
  await expect(card.getByTestId("open-record")).toHaveCount(1, { timeout: HELD_ENTRY_TIMEOUT });
  await expectDeviceQueueEmpty(page);
  await page.reload();
  await expect(card.getByTestId("retention-recorded")).toHaveAttribute(
    "data-account",
    "MAINTENANCE_FUND",
  );

  // And the partner reads the same.
  await signInAs(page, PARTNER.identifier);
  await page.goto("/today");
  await expect(
    page.getByTestId("day-read").getByTestId("motorcycle-75").getByTestId("retention-recorded"),
  ).toHaveAttribute("data-account", "MAINTENANCE_FUND");
});

test("a partner is told who reminders go to, and offered no switch", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/settings/notifications");
  await expect(page.getByTestId("push-enable")).toHaveCount(0);
  await expect(page.getByTestId("push-disable")).toHaveCount(0);
});

test("a partner sees a photograph the server refused, with its reason, and can let it go", async ({
  page,
}) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/today");
  await expect(page.getByTestId("read-only-day")).toBeVisible();
  // Nothing of a partner's is waiting on the header: no entry badge, and no
  // photograph badge while none is refused.
  await expect(page.getByTestId("sync-online")).toHaveCount(0);
  await expect(page.getByTestId("refused-photos")).toHaveCount(0);

  // The account's own id, from its personal-data package: the queue files
  // every item under the account that queued it, and shows it to that one.
  // Asked from inside the page, under the browser's own session.
  const { account } = await page.evaluate(async () => {
    const response = await fetch("/api/privacy/export?kind=user&id=self");
    if (!response.ok) throw new Error(`export answered ${response.status}`);
    return (await response.json()) as { account: { id: string } };
  });

  // A photograph the server refused after the picker had moved on: left on the
  // device, refused, with nothing but the header to say so. Written straight
  // into the device's own database, as the queue would have left it.
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some((db) => db.name === "mytaximanager"),
      ),
    )
    .toBe(true);
  await page.evaluate(
    (ownerId) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("mytaximanager");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("pendingAttachments", "readwrite");
          transaction.objectStore("pendingAttachments").put({
            id: crypto.randomUUID(),
            blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
            contentType: "image/jpeg",
            fileName: null,
            subject: { contributionId: "55555555-5555-4555-8555-555555555555" },
            day: "2026-09-01",
            ownerId,
            queuedAt: Date.now(),
            attempts: 0,
            sizeBytes: 3,
            rejectedReasonKey: "attachment.tooLarge",
            rejectedParams: { limit: 15 },
          });
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    account.id,
  );
  await page.reload();

  const badge = page.getByTestId("refused-photos");
  await expect(badge).toBeVisible();
  await badge.locator("summary").click();
  await expect(badge.getByTestId("rejected-reason")).toContainText("15");

  // Letting go asks twice.
  await badge.getByTestId("discard-rejected").click();
  await badge.getByTestId("discard-rejected").click();
  await expect(page.getByTestId("refused-photos")).toHaveCount(0);
});

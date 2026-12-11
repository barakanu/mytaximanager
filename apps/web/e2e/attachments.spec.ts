import { type Locator, type Page, type Request } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { addExpense } from "./support/records";
import {
  PNG,
  STORAGE_ENDPOINT as endpoint,
  reachStorageFrom,
  requireStorage,
  storageAllowsOrigin,
} from "./support/storage";

/**
 * A photograph of a receipt, from the browser to object storage and back.
 *
 * The one flow that crosses three systems: the application issues a ticket, the
 * browser sends the bytes straight to storage, and the application records the
 * attachment only once storage says the object is there. The server's own
 * answer is what is waited for — the attachment listed after a reload, and a
 * signed link that returns the bytes — not the picker's badge.
 *
 * It needs a real S3-compatible store (RustFS in development), configured
 * through the same `STORAGE_*` variables the server reads (`support/storage.ts`).
 * Each test records the expense it photographs, and every route a test puts
 * between the page and the network is in place before its first navigation.
 */

/**
 * Storage as a test wants it at each moment: swallowing the upload, refusing
 * the connection, or carrying it (relayed when the store's CORS list does not
 * name this origin — see `storageAllowsOrigin`).
 */
type StorageMode = "hang" | "refuse" | "carry";

async function controlStorage(page: Page, origin: string) {
  const relay = !(await storageAllowsOrigin(origin));
  const state = { mode: "carry" as StorageMode, puts: 0 };
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === "PUT") state.puts += 1;
    switch (state.mode) {
      case "hang":
        return new Promise<void>(() => undefined);
      case "refuse":
        return route.abort("internetdisconnected");
      case "carry": {
        if (!relay) return route.continue();
        const response = await route.fetch();
        return route.fulfill({
          response,
          headers: { ...response.headers(), "access-control-allow-origin": origin },
        });
      }
    }
  });
  return state;
}

/**
 * Records an expense, opens its page from the list and returns its documents.
 *
 * The receipt is attached on the record's own page: the list is rows, and a
 * row carries nothing to photograph with.
 */
async function expenseDocuments(page: Page, description: string) {
  await addExpense(page, { amount: "18000", category: "REPAIR", description });
  await page.goto("/expenses");
  const row = page.getByTestId("expense-list").locator("li").filter({ hasText: description });
  await expect(row).toBeVisible();
  await row.locator('a[href^="/expenses/"]').click();
  await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]+$/);
  return recordDocuments(page);
}

/** The documents of the record whose page is open. */
function recordDocuments(page: Page) {
  return page.getByRole("main").getByTestId("attachments");
}

/**
 * Opens a documents panel if it is folded. On a record's own page the panel is
 * drawn open, with the photograph buttons already showing; in a list it is a
 * fold whose summary has to be tapped first.
 */
async function unfold(panel: Locator): Promise<void> {
  const summary = panel.locator("summary");
  if ((await summary.count()) > 0 && (await summary.first().isVisible())) {
    await summary.first().click();
  }
}

function isConfirmation(request: Request): boolean {
  return (
    request.url().endsWith("/api/attachments") &&
    request.method() === "POST" &&
    (request.postData() ?? "").includes('"confirm"')
  );
}

test.beforeAll(() => {
  resetDatabase();
});

test("a photograph attached to an expense is stored, listed and opened", async ({
  page,
  baseURL,
}) => {
  await requireStorage();
  await reachStorageFrom(page, new URL(baseURL!).origin);

  const description = "Clutch invoice, moto 1";
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses");
  const documents = await expenseDocuments(page, description);
  await unfold(documents);
  const confirmed = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/attachments") &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes('"confirm"'),
  );
  // The file chooser rather than the camera: the gallery path is the one a
  // single `capture` input used to make unreachable on a phone.
  const chooser = documents.getByTestId("attachment-file");
  await expect(chooser).not.toHaveAttribute("capture");
  await expect(documents.getByTestId("attachment-camera")).toHaveAttribute(
    "capture",
    "environment",
  );
  await chooser.setInputFiles({ name: "invoice.png", mimeType: "image/png", buffer: PNG });
  expect((await confirmed).status()).toBe(200);

  // What the server holds, read back after a reload rather than from the picker.
  await page.reload();
  const listed = recordDocuments(page);
  await unfold(listed);
  const item = listed.locator("li");
  await expect(item).toHaveCount(1);
  // No file name is kept, so the list names the type.
  await expect(item).toContainText(/image\/(png|jpeg)/);

  // Opening it is a link, in a new tab, to the route that follows a signed
  // address to the bytes — a real link, because iOS refuses a tab opened
  // after an `await`.
  const open = item.getByTestId("attachment-open");
  await expect(open).toHaveAttribute("href", /^\/api\/attachments\/[0-9a-f-]+\/open$/);
  await expect(open).toHaveAttribute("target", "_blank");
  const opened = page.context().waitForEvent("page");
  await open.click();
  const viewer = await opened;
  await viewer.waitForURL((url) => url.toString().startsWith(endpoint));
  const link = viewer.url();
  expect(link.startsWith(endpoint)).toBe(true);
  const object = await page.request.get(link);
  expect(object.status()).toBe(200);
  expect((await object.body()).length).toBeGreaterThan(0);
  await viewer.close();

  // Withdrawing it asks first. Declining keeps the receipt; confirming
  // removes it, and the server agrees after a reload.
  await item.getByTestId("attachment-remove").click();
  await expect(item.getByTestId("attachment-remove-confirm")).toBeVisible();
  await item.getByTestId("attachment-remove-cancel").click();
  await expect(item.getByTestId("attachment-remove-confirm")).toHaveCount(0);
  await expect(listed.locator("li")).toHaveCount(1);

  await item.getByTestId("attachment-remove").click();
  await item.getByTestId("attachment-remove-confirm").click();
  await expect(listed.locator("li")).toHaveCount(0);
  await page.reload();
  const afterRemoval = recordDocuments(page);
  await unfold(afterRemoval);
  await expect(afterRemoval.locator("li")).toHaveCount(0);
});

/**
 * How long a photograph kept on the device may take to go up once storage is
 * back: the drain wakes when its backoff ends, and a drain that fired while
 * storage was still refusing pushes the next one out (2 s, 8 s, 30 s).
 */
const RESUMED_UPLOAD_TIMEOUT = 60_000;

test("a photograph whose upload is cut off is kept through a reload and attached once", async ({
  page,
  baseURL,
}) => {
  await requireStorage();
  test.setTimeout(120_000);

  const storage = await controlStorage(page, new URL(baseURL!).origin);
  const description = "Brake pads, weak signal";
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses");
  const documents = await expenseDocuments(page, description);
  // The queue's owner is named before anything is picked.
  await expect(page.getByTestId("sync-online")).toBeAttached();

  // A slow uplink: the bytes leave and nothing comes back.
  storage.mode = "hang";
  await unfold(documents);
  const uploading = page.waitForRequest(
    (request) => request.method() === "PUT" && request.url().startsWith(endpoint),
  );
  await documents
    .getByTestId("attachment-file")
    .setInputFiles({ name: "pads.png", mimeType: "image/png", buffer: PNG });
  await uploading;
  // On the device from the moment it was chosen, and counted with the record.
  await expect(documents.getByTestId("attachment-pending")).toHaveCount(1);

  // The page goes away mid-upload — a reload stands for the phone locked or
  // the app killed — and comes back to a store it cannot reach.
  storage.mode = "refuse";
  const refused = page.waitForEvent(
    "requestfailed",
    (request) =>
      request.method() === "PUT" &&
      (request.failure()?.errorText ?? "").includes("INTERNET_DISCONNECTED"),
  );
  await page.reload();
  await refused;

  const kept = recordDocuments(page);
  await unfold(kept);
  await expect(kept.getByTestId("attachment-pending")).toHaveCount(1);
  await expect(page.getByTestId("sync-unreachable")).toBeVisible();

  // The network returns: the drain resumes on its own, without a tap.
  const confirmations: boolean[] = [];
  page.on("response", async (response) => {
    if (!isConfirmation(response.request()) || response.status() !== 200) return;
    const body = (await response.json().catch(() => ({}))) as { alreadyRecorded?: boolean };
    confirmations.push(body.alreadyRecorded === true);
  });
  const confirmed = page.waitForResponse((response) => isConfirmation(response.request()), {
    timeout: RESUMED_UPLOAD_TIMEOUT,
  });
  storage.mode = "carry";
  expect((await confirmed).status()).toBe(200);
  await expect(kept.getByTestId("attachment-pending")).toHaveCount(0);
  await expect(kept.locator("li")).toHaveCount(1);

  // Exactly once, as the server holds it.
  await page.reload();
  const listed = recordDocuments(page);
  await unfold(listed);
  await expect(listed.locator("li")).toHaveCount(1);
  await expect(listed.getByTestId("attachment-pending")).toHaveCount(0);
  expect(confirmations).toEqual([false]);
});

test("a confirmation whose answer is lost is replayed after a reload, not uploaded again", async ({
  page,
  baseURL,
}) => {
  await requireStorage();
  test.setTimeout(120_000);

  const storage = await controlStorage(page, new URL(baseURL!).origin);
  // The server records the attachment; its answer never reaches the phone.
  // Installed with the rest, before the first navigation, and armed only for
  // the photograph below: the first confirmation after that is lost.
  let armed = false;
  let recorded!: (status: number) => void;
  const lostAnswer = new Promise<number>((resolve) => {
    recorded = resolve;
  });
  await page.route("**/api/attachments", async (route) => {
    if (!armed || !isConfirmation(route.request())) return route.continue();
    armed = false;
    const response = await route.fetch();
    recorded(response.status());
    return route.abort("connectionreset");
  });

  const description = "Chain kit, answer lost";
  await signIn(page, MANAGER.identifier);
  await page.goto("/expenses");
  const documents = await expenseDocuments(page, description);
  await expect(page.getByTestId("sync-online")).toBeAttached();

  armed = true;
  await unfold(documents);
  await documents
    .getByTestId("attachment-file")
    .setInputFiles({ name: "chain.png", mimeType: "image/png", buffer: PNG });
  expect(await lostAnswer).toBe(200);
  await expect(documents.getByTestId("attachment-pending")).toHaveCount(1);

  const replayed = page.waitForResponse(
    (response) => isConfirmation(response.request()) && response.status() === 200,
    { timeout: RESUMED_UPLOAD_TIMEOUT },
  );
  await page.reload();
  expect(await (await replayed).json()).toMatchObject({ alreadyRecorded: true });

  const listed = recordDocuments(page);
  await unfold(listed);
  await expect(listed.getByTestId("attachment-pending")).toHaveCount(0);
  await expect(listed.locator("li")).toHaveCount(1);
  // The bytes went up once: the replay named the key storage already had.
  expect(storage.puts).toBe(1);
});

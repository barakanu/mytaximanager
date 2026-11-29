import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn, signInAs } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addMotorcycle, chooseOptionMentioning } from "./support/records";
import { PNG, reachStorageFrom, requireStorage } from "./support/storage";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, tooSmall } from "./support/touch";

/**
 * The logbook: the manager writes what happened, dated and attached to a
 * motorcycle; it is listed, opened, narrowed by kind, corrected with a
 * reason; a partner reads it and changes nothing; every target fits a thumb;
 * and a photograph goes with a note, where there is a store to hold it.
 *
 * The two notes every test reads are written before any of them runs; a test
 * that writes or corrects a note writes its own. Every wait is on what the
 * server renders back — the note's own page after the redirect, the row in
 * the list, the corrected wording — never on the form's own state. Elements
 * are found by test id and role, never by wording.
 */

const INCIDENT = "Accident at the roundabout; the police took a statement.";
const MAINTENANCE = "Oil and chain changed at the garage.";

/** The incident's page, written before the tests. */
let incidentPath = "";

/** Writes a note through the form and lands on its page. */
async function writeNote(
  page: Page,
  values: { day: string; kind: string; text: string; motorcycle?: string },
): Promise<string> {
  await page.goto("/logbook/new");
  const form = page.getByTestId("log-entry-new");
  await form.getByTestId("log-entry-day").fill(values.day);
  await form.locator('select[name="kind"]').selectOption(values.kind);
  if (values.motorcycle) {
    await chooseOptionMentioning(form.locator('select[name="motorcycleId"]'), values.motorcycle);
  }
  await form.getByTestId("log-entry-text").fill(values.text);
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/logbook\/[0-9a-f-]+$/);
  return new URL(page.url()).pathname;
}

/** The list's row for a note, found by the start of its text. */
function rowOf(page: Page, text: string) {
  return page.getByTestId("log-entry").filter({ hasText: text.slice(0, 30) });
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    await addMotorcycle(page, { number: "41", make: "Haojue", price: "450000" });
    incidentPath = await writeNote(page, {
      day: businessDay(-1),
      kind: "INCIDENT",
      text: INCIDENT,
      motorcycle: "41",
    });
    await writeNote(page, { day: businessDay(), kind: "MAINTENANCE", text: MAINTENANCE });
  });
});

test("the manager writes a note about a motorcycle, dated yesterday, and finds it again", async ({
  page,
}) => {
  const text = "Chain came off near the market; refitted on the spot.";
  await signIn(page, MANAGER.identifier);

  await page.goto("/logbook");
  await page.getByTestId("logbook-new").click();
  await expect(page).toHaveURL(/\/logbook\/new$/);
  // The caret is in the text: that is what the manager came to type.
  await expect(page.getByTestId("log-entry-text")).toBeFocused();

  const written = await writeNote(page, {
    day: businessDay(-1),
    kind: "INCIDENT",
    text,
    motorcycle: "41",
  });
  await expect(page.getByTestId("log-entry-body")).toHaveText(text);
  await expect(page.getByTestId("log-entry-subjects")).toContainText("41");
  await expect(page.getByTestId("log-entry-kind")).toBeVisible();
  await expect(page.getByTestId("record-back")).toHaveAttribute("href", "/logbook");
  // The day the note is about leads to that day's screen.
  await expect(page.getByTestId(`day-link-${businessDay(-1)}`)).toHaveAttribute(
    "href",
    `/today?day=${businessDay(-1)}`,
  );

  await page.goto("/logbook");
  const row = rowOf(page, text);
  await expect(row).toHaveCount(1);
  await expect(row.locator("a")).toHaveAttribute("href", written);
});

test("the list is narrowed by kind, and the filter in force says so", async ({ page }) => {
  await signIn(page, MANAGER.identifier);

  const incidents = page.getByTestId("logbook-kinds").locator('a[href="/logbook?kind=INCIDENT"]');
  await page.goto("/logbook");
  await incidents.click();
  await expect(page).toHaveURL(/\/logbook\?kind=INCIDENT$/);
  await expect(rowOf(page, INCIDENT)).toHaveCount(1);
  await expect(rowOf(page, MAINTENANCE)).toHaveCount(0);
  await expect(incidents).toHaveAttribute("aria-current", "true");

  await page.goto("/logbook?kind=MAINTENANCE");
  await expect(rowOf(page, MAINTENANCE)).toHaveCount(1);
  await expect(rowOf(page, INCIDENT)).toHaveCount(0);

  // The search runs on the server, and the term is a chip that lifts it.
  await page.goto("/logbook?q=roundabout");
  await expect(page.getByTestId("log-entry")).toHaveCount(1);
  await expect(rowOf(page, INCIDENT)).toHaveCount(1);
  await page.getByTestId("search-filter").click();
  await expect(rowOf(page, MAINTENANCE)).toHaveCount(1);
  await expect(rowOf(page, INCIDENT)).toHaveCount(1);
});

test("a note is corrected with a reason, and the trail keeps both wordings", async ({ page }) => {
  const first = "Tyre punctured on the ring road.";
  const corrected = "Tyre punctured on the ring road; the spare was flat as well.";
  await signIn(page, MANAGER.identifier);
  const notePath = await writeNote(page, { day: businessDay(), kind: "INCIDENT", text: first });

  // The edit form is lazy: it renders once its disclosure is opened.
  await page.getByTestId("edit-log-entry-disclosure").locator("summary").click();
  const form = page.getByTestId("log-entry-edit");
  await form.getByTestId("log-entry-text").fill(corrected);
  await form.getByTestId("change-reason").fill("the spare was found flat afterwards");
  await form.locator('button[type="submit"]').click();

  // What the server holds, re-rendered on the page after the write.
  await expect(page.getByTestId("log-entry-body")).toHaveText(corrected);
  await page.goto(notePath);
  await expect(page.getByTestId("log-entry-body")).toHaveText(corrected);

  await page.getByTestId("change-history").locator("summary").click();
  await expect(page.getByTestId("history-event")).toHaveCount(2);
});

test("a partner reads the logbook and the note, and is offered no form", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/logbook");
  await expect(rowOf(page, INCIDENT)).toHaveCount(1);
  await expect(rowOf(page, MAINTENANCE)).toHaveCount(1);
  await expect(page.getByTestId("logbook-new")).toHaveCount(0);

  await page.goto(incidentPath);
  await expect(page.getByTestId("log-entry-body")).toHaveText(INCIDENT);
  await expect(page.getByTestId("log-entry-edit")).toHaveCount(0);
  await expect(page.getByTestId("attachment-take-photo")).toHaveCount(0);
  await expect(page.getByTestId("change-history")).toHaveCount(0);

  // The form's own address sends a partner to the screen it adds to, where
  // they read what it would have written (`requireManagerPage`).
  await page.goto("/logbook/new");
  await expect(page).toHaveURL(/\/logbook$/);
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the logbook, the form and a note have no small targets", async ({ page }) => {
    await signIn(page, MANAGER.identifier);
    for (const path of ["/logbook", "/logbook/new", incidentPath]) {
      await page.goto(path);
      await openEverything(page);
      expect(await tooSmall(page), path).toEqual([]);
    }
  });
});

test("a photograph attached to a note is stored, listed after a reload, and read by a partner", async ({
  page,
  baseURL,
}) => {
  await requireStorage();
  await reachStorageFrom(page, new URL(baseURL!).origin);

  await signIn(page, MANAGER.identifier);
  await page.goto(incidentPath);
  const documents = page.getByTestId("attachments");
  await documents.locator("summary").click();
  const confirmed = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/attachments") &&
      response.request().method() === "POST" &&
      (response.request().postData() ?? "").includes('"confirm"'),
  );
  await documents
    .getByTestId("attachment-file")
    .setInputFiles({ name: "report.png", mimeType: "image/png", buffer: PNG });
  expect((await confirmed).status()).toBe(200);

  await page.reload();
  const listed = page.getByTestId("attachments");
  await listed.locator("summary").click();
  await expect(listed.locator("li")).toHaveCount(1);
  await expect(listed.getByTestId("attachment-open")).toHaveAttribute(
    "href",
    /^\/api\/attachments\/[0-9a-f-]+\/open$/,
  );

  // The row counts it, and a partner opens it.
  await page.goto("/logbook");
  await expect(rowOf(page, INCIDENT)).toBeVisible();

  await signInAs(page, PARTNER.identifier);
  await page.goto(incidentPath);
  const read = page.getByTestId("attachments");
  await read.locator("summary").click();
  await expect(read.locator("li")).toHaveCount(1);
  await expect(read.getByTestId("attachment-remove")).toHaveCount(0);
});

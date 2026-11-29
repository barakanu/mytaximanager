import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, asUser, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addMotorcycle } from "./support/records";
import { SETUP_TIMEOUT } from "./support/timing";
import { PHONE, openEverything, tooSmall } from "./support/touch";

/**
 * The to-do list: the manager puts a recurring task on it, marks it done from
 * the row, and finds it in the archive with the next occurrence on the list;
 * a partner reads the same list and can change nothing on it.
 *
 * A task done once, with its next occurrence waiting, is on the list before
 * the tests: what the partner and the phone read. Every wait is on what the
 * server renders back — a row inside a section, the archive's count — never
 * on the form's own state.
 */

const TITLE = "Monthly service";
/** The task on the list before the tests, done once and due again next month. */
const KEPT = "Tyre pressure";

/** A task's row in one section of the list. */
function rowIn(page: Page, section: string, title: string) {
  return page.getByTestId(section).locator('li[data-testid^="task-"]').filter({ hasText: title });
}

/** Fills the open task form: monthly, due today, on the one motorcycle; lands on the list. */
async function addMonthlyTask(page: Page, title: string): Promise<void> {
  const form = page.getByTestId("add-task");
  await form.getByTestId("task-title").fill(title);
  await form.getByTestId("task-due-on").fill(businessDay(0));
  await form.locator('select[name="recurrence"]').selectOption("MONTHLY");
  // The one motorcycle on the list, after "the whole fleet".
  await form.locator('select[name="motorcycleId"]').selectOption({ index: 1 });
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/tasks$/);
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT);
  resetDatabase();
  await asUser(browser, testInfo, MANAGER.identifier, async (page) => {
    await addMotorcycle(page, { number: "1", make: "Haojue", price: "450000" });
    await page.goto("/tasks/new");
    await addMonthlyTask(page, KEPT);
    await rowIn(page, "tasks-today", KEPT).getByTestId("task-done").click();
    await expect(rowIn(page, "tasks-later", KEPT)).toBeVisible();
  });
});

test("the manager puts a monthly task due today on moto 1, and marks it done", async ({ page }) => {
  await signIn(page, MANAGER.identifier);

  await page.goto("/tasks");
  await page.getByTestId("new-task").click();
  await expect(page).toHaveURL(/\/tasks\/new$/);
  await addMonthlyTask(page, TITLE);

  // Saved, and sent to the list, where it sits under today's heading.
  const row = rowIn(page, "tasks-today", TITLE);
  await expect(row).toBeVisible();
  await expect(row).toContainText("1");

  // One tap on the row: done, into the archive, and the next occurrence —
  // a month on — is on the list under what is coming.
  await row.getByTestId("task-done").click();
  const history = page.getByTestId("tasks-history");
  await expect(history).toBeVisible();
  await expect(page.getByTestId("tasks-today")).toHaveCount(0);
  await expect(rowIn(page, "tasks-later", TITLE)).toBeVisible();

  await history.locator("summary").click();
  const archived = rowIn(page, "tasks-history", TITLE);
  await expect(archived).toBeVisible();
  await expect(archived).toContainText(MANAGER.name);
  await expect(archived.getByTestId("task-reopen")).toBeVisible();

  // The task's own page says when it was done and points at the next one.
  await archived.locator("a").click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]+$/);
  await expect(page.getByTestId("task-done-note")).toBeVisible();
  await page.getByTestId("task-next").locator("a").click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]+$/);
  await expect(page.getByTestId("task-previous")).toBeVisible();
  await expect(page.getByTestId("task-done")).toBeVisible();
});

test("a partner reads the list and changes nothing on it", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/tasks");
  await expect(rowIn(page, "tasks-later", KEPT)).toBeVisible();
  await expect(page.getByTestId("new-task")).toHaveCount(0);
  await expect(page.getByTestId("task-done")).toHaveCount(0);
  await page.getByTestId("tasks-history").locator("summary").click();
  await expect(rowIn(page, "tasks-history", KEPT)).toBeVisible();
  await expect(page.getByTestId("task-reopen")).toHaveCount(0);

  // The form page is not theirs either.
  await page.goto("/tasks/new");
  await expect(page).toHaveURL(/\/tasks$/);
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the list, the form and a task's page have no small targets", async ({ page }) => {
    await signIn(page, MANAGER.identifier);

    await page.goto("/tasks");
    await expect(page.getByTestId("tasks-later")).toBeVisible();
    await openEverything(page);
    expect(await tooSmall(page, "main"), "/tasks").toEqual([]);

    await page.goto("/tasks/new");
    await expect(page.getByTestId("add-task")).toBeVisible();
    expect(await tooSmall(page, "main"), "/tasks/new").toEqual([]);

    await page.goto("/tasks");
    await rowIn(page, "tasks-later", KEPT).locator("a").first().click();
    await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]+$/);
    // The correction form mounts on the panel's first open, which only a
    // hydrated page hears: a tap before that opens an empty panel. Tapped
    // again until the form is there, then everything else is opened.
    const edit = page.getByTestId("edit-task-disclosure");
    await expect(async () => {
      if (!(await edit.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await edit.locator("summary").click();
      } else {
        await edit.locator("summary").click();
        await edit.locator("summary").click();
      }
      await expect(page.getByTestId("edit-task")).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await openEverything(page);
    expect(await tooSmall(page, "main"), "a task").toEqual([]);
  });
});

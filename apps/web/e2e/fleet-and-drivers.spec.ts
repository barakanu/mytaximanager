import { expect, test } from "./support/test";
import { MANAGER, signIn } from "./support/accounts";
import { businessDay } from "./support/calendar";
import { resetDatabase } from "./support/database";
import { addDriver, addMotorcycle, chooseOptionMentioning } from "./support/records";

/**
 * Who rides what: a handover on the day it happens, and the people and
 * motorcycles that are history folded out of the way.
 *
 * A motorcycle and a driver each have a page of their own now; the lists are
 * rows that open them. Every wait is on what the server renders back — the
 * rider named on a page, a row inside the archive — never on the form's own
 * state. Each test adds the motorcycles and the drivers it reads.
 */

test.beforeAll(() => {
  resetDatabase();
});

test("a motorcycle is handed to another driver on the same day, with the dates offered", async ({
  page,
}) => {
  const FIRST = "Emmy Noether";
  const NEXT = "Lise Meitner";
  await signIn(page, MANAGER.identifier);
  const motorcycle21 = await addMotorcycle(page, { number: "21", make: "Bajaj", price: "550000" });
  const firstDriver = await addDriver(page, { name: FIRST, phone: "+1 555 555 0123" });
  await addDriver(page, { name: NEXT });

  // The first rider, from a day in the past, put on the motorcycle from the
  // driver's own page.
  await page.goto(firstDriver);
  await page.getByTestId("assign-disclosure").locator("summary").click();
  const assign = page.getByTestId("assign-driver");
  await chooseOptionMentioning(assign.locator('select[name="motorcycleId"]'), "21");
  await assign.locator('input[name="startsOn"]').fill("2026-02-02");
  await assign.getByTestId("change-reason").fill("first assignment");
  await assign.locator('button[type="submit"]').click();
  // The page now holds a current assignment: there is something to end.
  await expect(page.getByTestId("end-assignment")).toHaveCount(1);
  await expect(page.getByTestId("assignment")).toContainText("21");

  // A phone number on the page is a number a thumb can call.
  await expect(page.getByTestId("driver-phone")).toHaveAttribute("href", "tel:+15555550123");

  // The fleet's row names its rider and opens the motorcycle's page, which
  // opens its own performance.
  await page.goto("/fleet");
  const row = page.getByTestId("fleet-21");
  await expect(row).toContainText(FIRST);
  await row.getByRole("link").click();
  await expect(page).toHaveURL(motorcycle21);
  await expect(page.getByTestId("rider")).toContainText(FIRST);
  await expect(page.getByTestId("performance-link")).toHaveAttribute(
    "href",
    /^\/performance\?motorcycle=[0-9a-f-]+#motorcycle-/,
  );

  // The handover, from the page, with the date left at what the form offers:
  // today. Ending the first rider today and starting the next today was the
  // pair of defaults the database refused.
  await page.getByTestId("rider-disclosure-21").locator("summary").click();
  const handover = page.getByTestId("assign-motorcycle-21");
  // The rider already on it is not offered as their own replacement.
  await expect(handover.locator('select[name="driverId"] option', { hasText: FIRST })).toHaveCount(
    0,
  );
  await handover.locator('select[name="driverId"]').selectOption({ label: NEXT });
  await handover.getByTestId("change-reason").fill("handover");
  await handover.locator('button[type="submit"]').click();
  await expect(page.getByTestId("rider")).toContainText(NEXT);

  await page.goto("/today");
  await expect(page.getByTestId("motorcycle-21")).toContainText(NEXT);

  // The first rider no longer rides anything: nothing left to end.
  await page.goto(firstDriver);
  await expect(page.getByTestId("end-assignment")).toHaveCount(0);
});

test("the photo and the file chooser are two separate controls", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "26", make: "Bajaj", price: "550000" });
  const documents = page.getByTestId("attachments");
  await documents.locator("summary").click();
  await expect(documents.getByTestId("attachment-take-photo")).toBeVisible();
  await expect(documents.getByTestId("attachment-choose-file")).toBeVisible();
  await expect(documents.getByTestId("attachment-camera")).toHaveAttribute(
    "capture",
    "environment",
  );
  await expect(documents.getByTestId("attachment-file")).not.toHaveAttribute("capture");
  await expect(documents.getByTestId("attachment-file")).toHaveAttribute(
    "accept",
    /application\/pdf/,
  );
});

test("a driver who left is folded into the archive, still correctable", async ({ page }) => {
  const LEAVER = "Mary Somerville";
  await signIn(page, MANAGER.identifier);
  const driverPage = await addDriver(page, { name: LEAVER });

  // The edit form is lazy: it renders once its disclosure is opened.
  const edit = page.getByTestId("edit-driver");
  await edit.locator("summary").first().click();
  await edit.locator('select[name="status"]').selectOption("LEFT");
  await edit.getByTestId("change-reason").fill("left the fleet");
  await edit.locator('button[type="submit"]').click();
  // The server's answer, not the form's own state: the erasure is offered
  // only once the driver is recorded as gone.
  await expect(page.getByTestId("anonymize-zone")).toBeVisible();

  await page.goto("/drivers");
  const archive = page.getByTestId("drivers-archive");
  await expect(archive).toBeVisible();
  // Out of the working list...
  await expect(
    page.getByTestId("drivers-list").locator('[data-testid^="driver-"]', { hasText: LEAVER }),
  ).toHaveCount(0);
  // ...and in the archive, a row that still opens the page where a departed
  // driver's record can be corrected — a leaving date typed wrong, a return.
  await archive.locator("summary").first().click();
  const row = archive.locator('[data-testid^="driver-"]', { hasText: LEAVER });
  await expect(row).toBeVisible();
  await row.getByRole("link").click();
  await expect(page).toHaveURL(driverPage);
  await expect(page.getByTestId("edit-driver")).toHaveCount(1);
});

test("a motorcycle's dates are refused under the field that is wrong", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/fleet/new");
  const form = page.getByTestId("add-motorcycle");
  const acquiredOn = form.locator('input[name="acquiredOn"]');
  const enteredServiceOn = form.locator('input[name="enteredServiceOn"]');

  // The picker itself stops at today. A page rendered before midnight and
  // submitted after it, or a clock the browser trusts and the fleet does not,
  // is what reaches the server: the ceiling is lifted here to stand in for it.
  await expect(acquiredOn).toHaveAttribute("max", businessDay());
  await acquiredOn.evaluate((input) => input.removeAttribute("max"));
  await form.locator('input[name="number"]').fill("22");
  await form.locator('input[name="make"]').fill("Bajaj");
  await form.locator('input[name="purchasePrice"]').fill("500000");
  await acquiredOn.fill(businessDay(1));
  await enteredServiceOn.fill("");
  await form.locator('button[type="submit"]').click();

  // The refusal names the purchase date: under that field, described by it,
  // and holding the focus a thumb on the submit button had left elsewhere.
  // Nothing was recorded, so the form is still the page.
  await expect(acquiredOn).toHaveAttribute("aria-invalid", "true");
  await expect(acquiredOn).toBeFocused();
  const describedBy = await acquiredOn.getAttribute("aria-describedby");
  await expect(form.locator(`[id="${describedBy}"][role="alert"]`)).toBeVisible();
  await expect(enteredServiceOn).not.toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/fleet\/new$/);

  // A service date before the purchase is the schema's refusal, placed the
  // same way, and brought into view. The picker stops at the purchase too;
  // its floor is lifted to stand for a form that reaches the server anyway.
  await acquiredOn.fill("2026-02-01");
  await expect(enteredServiceOn).toHaveAttribute("min", "2026-02-01");
  await enteredServiceOn.evaluate((input) => input.removeAttribute("min"));
  await enteredServiceOn.fill("2026-01-15");
  await form.locator('button[type="submit"]').click();
  await expect(enteredServiceOn).toHaveAttribute("aria-invalid", "true");
  await expect(enteredServiceOn).toBeFocused();
  const serviceDescribedBy = await enteredServiceOn.getAttribute("aria-describedby");
  await expect(form.locator(`[id="${serviceDescribedBy}"][role="alert"]`)).toBeInViewport();
  await expect(page).toHaveURL(/\/fleet\/new$/);
  await page.goto("/fleet");
  await expect(page.getByTestId("fleet-22")).toHaveCount(0);
});

test("selling starts on the page: the exit date is required, then the price is asked for", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "23", make: "Honda", price: "480000", plate: "AB-123-CD" });

  // The plate is under the title, not only in the edit form.
  await expect(page.getByTestId("plate")).toHaveText("AB-123-CD");

  const edit = page.getByTestId("edit-motorcycle-23");
  await edit.locator("summary").click();
  const leftServiceOn = edit.getByTestId("left-service-23");
  await expect(leftServiceOn).not.toHaveAttribute("required", "");
  await edit.locator('select[name="status"]').selectOption("SOLD");
  // Choosing "Vendue" makes the day it left required, offers today for it,
  // and lets nothing later than today through.
  await expect(leftServiceOn).toHaveAttribute("required", "");
  await expect(leftServiceOn).toHaveValue(businessDay());
  await expect(leftServiceOn).toHaveAttribute("max", businessDay());
  await edit.getByTestId("change-reason").fill("sold the motorcycle");
  await edit.locator('button[type="submit"]').click();

  // Saved as sold with no price yet: the sale section is open on its form,
  // under a notice that the capital is short of the proceeds.
  const sale = page.getByTestId("sale");
  await expect(sale.getByTestId("sale-price-missing")).toBeVisible();
  await expect(sale.locator("details").first()).toHaveJSProperty("open", true);
  await expect(sale.getByTestId(/^sale-/).locator('input[name="amount"]')).toBeVisible();

  // And the fleet says so on its row, where the motorcycle stays until the
  // price is recorded.
  await page.goto("/fleet");
  await expect(page.getByTestId("fleet-23").getByTestId("sale-price-missing")).toBeVisible();
});

test("a motorcycle is added with the driver who takes it, in one form", async ({ page }) => {
  const RIDER = "Katherine Johnson";
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "27", make: "Bajaj", price: "500000" });
  await addDriver(page, { name: RIDER, motorcycle: "27" });

  await page.goto("/fleet/new");
  const form = page.getByTestId("add-motorcycle");
  await form.locator('input[name="number"]').fill("24");
  await form.locator('input[name="make"]').fill("Bajaj");
  await form.locator('input[name="purchasePrice"]').fill("500000");
  await form.locator('input[name="acquiredOn"]').fill("2026-01-02");
  await form.locator('input[name="enteredServiceOn"]').fill("2026-01-05");
  // A driver already riding another motorcycle is named with it, so the choice
  // is made knowingly.
  await chooseOptionMentioning(form.locator('select[name="riderId"]'), RIDER);
  await form.locator('button[type="submit"]').click();

  // Ridden at once, on the page the form opens.
  await expect(page).toHaveURL(/\/fleet\/[0-9a-f-]+$/);
  await expect(page.getByTestId("rider")).toContainText(RIDER);
});

test("a driver is added with the motorcycle they take, or refused with the rider it has", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "25", make: "Haojue", price: "450000" });

  await addDriver(page, { name: "Dorothy Hodgkin", joinedOn: "2026-03-01", motorcycle: "25" });
  // On the page with a current assignment: there is something to end.
  await expect(page.getByTestId("end-assignment")).toHaveCount(1);
  await expect(page.getByTestId("assignment")).toContainText("25");

  // The same motorcycle for a second new driver over the same days is one
  // rider too many: refused, explained, and no half-recorded driver.
  await page.goto("/drivers/new");
  const form = page.getByTestId("add-driver");
  await form.locator('input[name="name"]').fill("Barbara McClintock");
  await form.locator('input[name="joinedOn"]').fill("2026-03-01");
  await chooseOptionMentioning(form.locator('select[name="motorcycleId"]'), "25");
  await form.locator('button[type="submit"]').click();
  await expect(form.locator('[role="alert"]')).toBeVisible();
  await expect(page).toHaveURL(/\/drivers\/new$/);
  await page.goto("/drivers");
  await expect(
    page.locator('[data-testid^="driver-"]', { hasText: "Barbara McClintock" }),
  ).toHaveCount(0);

  await page.goto("/fleet");
  await expect(page.getByTestId("fleet-25")).toContainText("Dorothy Hodgkin");
});

test("a motorcycle's page reads its own figures for a period, and leads to them", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  const motorcycle = await addMotorcycle(page, { number: "28", make: "Honda", price: "600000" });

  // The month by default, in the URL once another period is chosen.
  await page.goto(motorcycle);
  const figures = page.getByTestId("motorcycle-figures");
  await expect(figures).toBeVisible();
  await page.goto(`${motorcycle}?period=quarter`);
  // The period travels to its expenses and its days.
  await expect(figures.getByTestId("motorcycle-expenses-link")).toHaveAttribute(
    "href",
    /^\/expenses\?period=quarter&motorcycle=[0-9a-f-]+$/,
  );
  await expect(figures.getByTestId("motorcycle-days-link")).toHaveAttribute(
    "href",
    /^\/performance\?period=quarter&motorcycle=[0-9a-f-]+#motorcycle-/,
  );

  // "Nouvelle dépense" opens the expense form on this motorcycle.
  await figures.getByTestId("motorcycle-new-expense").click();
  await expect(page).toHaveURL(/\/expenses\/new\?motorcycle=[0-9a-f-]+$/);
  const selected = page.getByTestId("add-expense").locator('select[name="motorcycleId"]');
  await expect(selected.locator("option:checked")).toContainText("28");
});

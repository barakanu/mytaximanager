import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn, signInAs } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { addDriver, addMotorcycle, collectFullDay } from "./support/records";

/**
 * What a driver is sent: the receipt of a day's takings, and the account of
 * the week, opened in WhatsApp on the driver's own number. Each test adds the
 * motorcycle, the driver and the takings it reads.
 */

test.beforeAll(() => {
  resetDatabase();
});

const PHONE = "+000 77 66 55";
const DIGITS = "000776655";

test("a driver's day has a receipt, and their week a statement, sent to their number", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "41", make: "Haojue", price: "450000" });
  const driverPage = await addDriver(page, {
    name: "Aryabhata",
    phone: PHONE,
    joinedOn: "2026-01-10",
    motorcycle: "41",
  });

  // The day handed over, then its record: the receipt opens WhatsApp on the
  // driver's own number, the figures already written.
  const card = await collectFullDay(page, "41");
  await card.getByTestId("open-record").click();
  const receipt = page.getByTestId("send-receipt");
  await expect(receipt).toHaveAttribute("href", new RegExp(`^https://wa\\.me/${DIGITS}\\?text=`));
  const receiptText = decodeURIComponent(
    new URL((await receipt.getAttribute("href")) ?? "").searchParams.get("text") ?? "",
  );
  expect(receiptText).toContain("Aryabhata");
  expect(receiptText).toContain("41");

  // The week on the driver's page: the day, the total, and the same number.
  await page.goto(driverPage);
  const statement = page.getByTestId("driver-statement");
  await expect(statement.getByTestId("statement-days").locator("li")).toHaveCount(1);
  await expect(statement.getByTestId("statement-paid")).not.toHaveText("");
  await expect(statement.getByTestId("driver-statement-share-whatsapp")).toHaveAttribute(
    "href",
    new RegExp(`^https://wa\\.me/${DIGITS}\\?text=`),
  );

  // Last week held nothing for this driver, and says so.
  await statement.getByTestId("statement-span-last-week").click();
  await expect(page.getByTestId("driver-statement").getByTestId("statement-days")).toHaveCount(0);
});

test("a partner reads a driver's statement, and has nothing to send", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await addMotorcycle(page, { number: "42", make: "TVS", price: "450000" });
  const driverPage = await addDriver(page, {
    name: "Brahmagupta",
    phone: PHONE,
    motorcycle: "42",
  });
  await collectFullDay(page, "42");

  await signInAs(page, PARTNER.identifier);
  await page.goto(driverPage);
  const statement = page.getByTestId("driver-statement");
  await expect(statement.getByTestId("statement-days").locator("li")).toHaveCount(1);
  await expect(statement.getByTestId("driver-statement-share-whatsapp")).toHaveCount(0);
});

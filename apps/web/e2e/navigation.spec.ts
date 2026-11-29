import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { PHONE } from "./support/touch";

/**
 * Getting around on a phone: the menu is a real modal, each role's bar holds
 * the four places in the order that role reaches for them, and a place's
 * other screens are one tap away in its title row.
 */

test.use(PHONE);

test.beforeAll(() => {
  resetDatabase();
});

test("the phone menu keeps Tab inside and gives focus back to its button", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/dashboard");

  const trigger = page.getByTestId("nav-menu");
  await trigger.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();

  const inside = () => sheet.evaluate((element) => element.contains(document.activeElement));
  const stops = await sheet.locator("a[href], button:not([disabled])").count();
  // Further than the sheet holds, both ways: focus never walks out onto the
  // page under the backdrop.
  for (let step = 0; step < stops + 2; step += 1) {
    await page.keyboard.press("Tab");
    expect(await inside()).toBe(true);
  }
  for (let step = 0; step < stops + 2; step += 1) {
    await page.keyboard.press("Shift+Tab");
    expect(await inside()).toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("the menu button wears an icon no place wears", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/capital");
  const bar = page.locator("nav").filter({ has: page.getByTestId("nav-menu") });
  const placeIcons = await bar
    .locator("a[href] use")
    .evaluateAll((uses) => uses.map((use) => use.getAttribute("href")));
  const menuIcon = await page.getByTestId("nav-menu").locator("use").getAttribute("href");
  expect(placeIcons).toHaveLength(4);
  expect(placeIcons).not.toContain(menuIcon);
});

test("a manager's bar holds the day, the money, the fleet and the reports", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  const bar = page.locator("nav").filter({ has: page.getByTestId("nav-menu") });
  const hrefs = await bar
    .locator("a[href]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs).toEqual(["/today", "/cashbook", "/fleet", "/dashboard"]);
  // A screen of a place marks the place: the debts are the money's.
  await page.goto("/debts");
  await expect(bar.locator('a[href="/cashbook"]')).toHaveAttribute("aria-current", "page");
});

test("a place's other screens are in its title row", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/week");
  // The screen on screen is the title; the place's others follow it.
  await expect(page.locator("main h1").filter({ visible: true })).toHaveCount(1);
  const row = page.getByRole("main").getByRole("navigation").filter({ visible: true });
  const hrefs = await row
    .locator("a[href]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs).toEqual(["/dashboard", "/statement", "/performance", "/profitability"]);
  await row.locator('a[href="/statement"]').click();
  await expect(page).toHaveURL(/\/statement$/);
});

test("the menu holds every screen under its place, and the closing has a page of its own", async ({
  page,
}) => {
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  await page.getByTestId("nav-menu").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const hrefs = await sheet
    .locator("a[href]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs.filter((href) => href !== "/settings" && href !== "/profile")).toEqual([
    "/today",
    "/cashbook",
    "/expenses",
    "/debts",
    "/capital",
    "/closing",
    "/fleet",
    "/drivers",
    "/tasks",
    "/logbook",
    "/dashboard",
    "/week",
    "/statement",
    "/performance",
    "/profitability",
  ]);
  await sheet.locator('a[href="/closing"]').click();
  await expect(page).toHaveURL(/\/closing$/);
  await expect(page.getByTestId("closing-card")).toBeVisible();
});

test("a partner's bar leads with the reports, and the capital is one tap into the money", async ({
  page,
}) => {
  await signIn(page, PARTNER.identifier);
  await page.goto("/dashboard");
  const bar = page.locator("nav").filter({ has: page.getByTestId("nav-menu") });
  const hrefs = await bar
    .locator("a[href]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs).toEqual(["/dashboard", "/cashbook", "/fleet", "/today"]);
  await bar.locator('a[href="/cashbook"]').click();
  await expect(page).toHaveURL(/\/cashbook$/);
  const row = page.getByRole("main").getByRole("navigation").filter({ visible: true });
  await row.locator('a[href="/capital"]').click();
  await expect(page).toHaveURL(/\/capital$/);
});

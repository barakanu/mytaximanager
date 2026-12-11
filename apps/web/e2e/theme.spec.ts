import { type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";

/**
 * Reading the application in the sun: a light theme chosen on the device,
 * written into the HTML by the server, and one that follows the system.
 */

test.beforeAll(() => {
  resetDatabase();
});

const pageColour = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("a theme chosen in the settings is the one the server renders next", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await signIn(page, MANAGER.identifier);
  await page.goto("/settings/profile");
  const dark = await pageColour(page);

  await page
    .getByTestId("theme-choice")
    .locator("label", { has: page.getByTestId("theme-light") })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect.poll(() => pageColour(page)).not.toBe(dark);
  const light = await pageColour(page);

  // In the HTML itself, before any script: nothing to flash on the next load.
  const html = await (await page.request.get("/today")).text();
  expect(html).toMatch(/<html[^>]*data-theme="light"/);

  await page.reload();
  await expect(page.getByTestId("theme-light")).toBeChecked();
  expect(await pageColour(page)).toBe(light);

  // Back to the system's choice, which is dark here: no attribute at all.
  await page
    .getByTestId("theme-choice")
    .locator("label", { has: page.getByTestId("theme-system") })
    .click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  await expect.poll(() => pageColour(page)).toBe(dark);
  const cleared = await (await page.request.get("/today")).text();
  expect(cleared).not.toMatch(/<html[^>]*data-theme=/);

  // And a system that asks for light gets the light palette with no choice made.
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => pageColour(page)).toBe(light);
});

test("no label on a phone's bottom bar is smaller than 12px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, MANAGER.identifier);
  await page.goto("/today");
  const bar = page.locator("nav").filter({ has: page.getByTestId("nav-menu") });
  const sizes = await bar
    .locator("a span, button span")
    .evaluateAll((spans) =>
      spans.map((span) => Number.parseFloat(getComputedStyle(span).fontSize)),
    );
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(12);
});

import { type ConsoleMessage } from "@playwright/test";
import { expect, test } from "./support/test";
import { MANAGER, PARTNER, signIn } from "./support/accounts";
import { resetDatabase } from "./support/database";
import { addMotorcycle } from "./support/records";

/**
 * Every screen hydrates once, and the browser has nothing to complain about.
 *
 * The report pages drew their help buttons inside a paragraph, which is not
 * valid HTML: the browser rebuilt the tree its own way, React found it did not
 * match what the server sent, and rebuilt every report on the phone after
 * painting it — seven to nine errors per page, caught by nothing, because no
 * test read the console. This one does, on the screens each role opens, and
 * fails on a hydration mismatch, an invalid-nesting warning or an uncaught
 * error.
 */

test.describe.configure({ timeout: 120_000 });

test.beforeAll(() => {
  resetDatabase();
});

/** What the browser is allowed to say: nothing, apart from the dev tools' own chatter. */
function problems(page: Parameters<typeof signIn>[0]): string[] {
  const seen: string[] = [];
  const isNoise = (text: string) =>
    text.includes("React DevTools") || text.includes("[HMR]") || text.includes("[Fast Refresh]");
  page.on("console", (message: ConsoleMessage) => {
    if (message.type() !== "error" && message.type() !== "warning") return;
    const text = message.text();
    if (isNoise(text)) return;
    seen.push(`${message.type()}: ${text.slice(0, 200)}`);
  });
  page.on("pageerror", (error) => seen.push(`pageerror: ${String(error).slice(0, 200)}`));
  return seen;
}

const MANAGER_SCREENS = [
  "/today",
  "/expenses",
  "/expenses/new",
  "/cashbook",
  "/cashbook/counts/new",
  "/debts",
  "/debts/new",
  "/capital",
  "/capital/contributions/new",
  "/dashboard",
  "/performance",
  "/profitability",
  "/week",
  "/statement",
  "/fleet",
  "/fleet/new",
  "/drivers",
  "/tasks",
  "/logbook",
  "/settings",
  "/settings/security",
  "/settings/accounts",
  "/settings/accounts/invite",
  "/settings/activity",
  "/settings/profile",
  "/settings/operation",
  "/settings/setup",
  "/settings/alerts",
  "/settings/fleet",
  "/closing",
  "/billing",
];

const PARTNER_SCREENS = [
  "/dashboard",
  "/capital",
  "/performance",
  "/cashbook",
  "/today",
  "/settings",
];

test("the manager's screens raise no console error", async ({ page }) => {
  await signIn(page, MANAGER.identifier);
  // Something on the screens: a motorcycle, so the day and the reports draw.
  await addMotorcycle(page, { number: "81", make: "Haojue", price: "500000" });
  const seen = problems(page);
  for (const path of MANAGER_SCREENS) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(seen, `${path} logged:\n${seen.join("\n")}`).toEqual([]);
  }
});

test("a partner's screens raise no console error", async ({ page }) => {
  await signIn(page, PARTNER.identifier);
  const seen = problems(page);
  for (const path of PARTNER_SCREENS) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(seen, `${path} logged:\n${seen.join("\n")}`).toEqual([]);
  }
});

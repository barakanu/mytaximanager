import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";

/**
 * The page as axe reads it: every rule it runs, and a failure for what it
 * rates serious or critical — a control with no name, text a reader cannot
 * make out against its ground, a role that lies about what an element does.
 * What it rates moderate or minor is left to review rather than to the suite.
 *
 * Run on the page as it stands, so a test calls it once the screen it is
 * about has settled. A `goto` settles on its own; a tap does not: a route
 * with a `loading.tsx` commits its URL on the skeleton, and the title and the
 * content stream in after — wait for an element of the page itself before
 * calling this. Each violation is listed with the elements it was found on,
 * which is what a fix needs.
 */
export async function expectNoSeriousViolations(page: Page, label: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      on: violation.nodes.map((node) => node.target.join(" ")).slice(0, 5),
    }));
  expect(serious, `${label}: accessibility violations axe rates serious or critical`).toEqual([]);
}

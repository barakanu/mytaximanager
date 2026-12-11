/**
 * Writes `history.json` from its generator: `pnpm --filter @mtm/services run
 * demo:history`. The generator is pure; this is the one line that touches the
 * disk, kept apart so a test can import the generator without writing a file.
 */
import { writeFileSync } from "node:fs";
import { generateHistory, renderHistory } from "./generate-history";

const history = generateHistory();
writeFileSync(new URL("./history.json", import.meta.url), renderHistory(history));
console.info("history.json written", {
  spanDays: history.spanDays,
  motorcycles: history.fleet.length,
  takings: history.takings.length,
  expenses: history.expenses.length,
  contributions: history.contributions.length,
});

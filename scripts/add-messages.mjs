/**
 * Inserts keys into both message catalogues at the same position.
 *
 * The catalogue test requires French and English to hold the same keys in the
 * same order; doing it by hand in two files is how they drift. Reads a JSON
 * description on stdin: `[{ namespace, after, key, fr, en }]`, where `after` is
 * the key the new one follows, or `null` to append to the namespace.
 *
 * Development helper, not part of the build.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { runMain } from "./lib/run-main.mjs";

const MESSAGES = new URL("../packages/platform/messages/", import.meta.url);
const LOCALES = ["fr", "en"];

/**
 * Each entry's key, inserted into every catalogue after its anchor. Throws —
 * before anything is written — on a namespace that does not exist, a key that
 * already does, or an anchor that is missing.
 */
export function withMessages(catalogues, entries) {
  for (const entry of entries) {
    for (const [locale, catalogue] of Object.entries(catalogues)) {
      const group = catalogue[entry.namespace];
      if (!group) throw new Error(`unknown namespace ${entry.namespace}`);
      if (entry.key in group) throw new Error(`${entry.namespace}.${entry.key} already exists`);

      const rebuilt = {};
      let inserted = false;
      for (const [key, value] of Object.entries(group)) {
        rebuilt[key] = value;
        if (key === entry.after) {
          rebuilt[entry.key] = entry[locale];
          inserted = true;
        }
      }
      if (!inserted) {
        if (entry.after !== null) {
          throw new Error(`missing anchor ${entry.namespace}.${entry.after}`);
        }
        rebuilt[entry.key] = entry[locale];
      }
      catalogue[entry.namespace] = rebuilt;
    }
  }
  return catalogues;
}

function main() {
  const entries = JSON.parse(readFileSync(0, "utf8"));
  const catalogues = Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      JSON.parse(readFileSync(new URL(`${locale}.json`, MESSAGES), "utf8")),
    ]),
  );
  for (const [locale, catalogue] of Object.entries(withMessages(catalogues, entries))) {
    writeFileSync(new URL(`${locale}.json`, MESSAGES), `${JSON.stringify(catalogue, null, 2)}\n`);
  }
  console.info(`added ${entries.length} key(s)`);
  return 0;
}

await runMain(import.meta.url, main);

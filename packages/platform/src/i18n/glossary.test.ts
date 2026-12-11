import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";

/**
 * One term, one meaning.
 *
 * The screens named one figure three ways and gave one word three figures:
 * "Journal" was both the cash book's movements and the logbook, "Dettes" was
 * a supplier balance on one screen and every debt both ways on another,
 * "Résultat d'exploitation" was the fleet's result on the capital screen and a
 * motorcycle's margin on the profitability screen. Each term of the glossary
 * below is a label only where it means what the glossary says, and a new key
 * that reuses one for another figure fails here.
 */

type Tree = string | { [key: string]: Tree };

function leaves(value: Tree, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

const ENTRIES = leaves(fr as Tree);

/** Each term, and every key allowed to be exactly that label. */
const GLOSSARY: Readonly<Record<string, readonly string[]>> = {
  // What the two accounts hold together; each account by its own name.
  Trésorerie: ["nav.cashbook", "cashbook.title", "capital.cashOnHand"],
  Caisse: ["account.CASH"],
  "Fonds d’entretien": ["account.MAINTENANCE_FUND"],
  // What the fleet owes, and what is owed to it.
  Dettes: ["debts.owed", "statementText.supplierDebts"],
  Avances: ["debts.receivable", "driver.advances", "statementText.advances"],
  "Dettes et avances": ["nav.debts", "debts.title"],
  // The fleet's result since the first day, and a motorcycle's own margin.
  "Résultat d’exploitation": ["capital.operatingResult"],
  "Marge directe": ["profitability.operatingResult"],
  // The cash book's lines, and the notes the figures cannot hold.
  Mouvements: ["cashbook.journal", "record.ledgerLines"],
  "Journal de bord": ["nav.logbook", "logbook.title"],
};

describe("the glossary", () => {
  for (const [term, keys] of Object.entries(GLOSSARY)) {
    it(`uses "${term}" as a label only where it means what the glossary says`, () => {
      const used = ENTRIES.filter(([, value]) => value === term).map(([key]) => key);
      expect(used.sort()).toEqual([...keys].sort());
    });
  }

  it("keeps the word journal for the logbook", () => {
    const journal = ENTRIES.filter(([, value]) => /(^|[^\p{L}])journal([^\p{L}]|$)/iu.test(value))
      .map(([key]) => key)
      .filter((key) => !key.startsWith("logbook.") && key !== "nav.logbook");
    expect(journal).toEqual([]);
  });

  it("names no figure plainly net", () => {
    const net = ENTRIES.filter(([, value]) => /^net\b/i.test(value)).map(([key]) => key);
    expect(net).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { PIN_MAX_DIGITS, PIN_MIN_DIGITS } from "@mtm/domain";
import fr from "@mtm/platform/i18n/messages/fr.json";
import { RULE_ARGUMENTS, translateMessage } from "./messages";

/** A translator that shows what it was handed, so the test reads the arguments. */
function echo(key: string, values?: Record<string, string | number>): string {
  if (key === "debt.one") return "Dette";
  return values ? `${key} ${JSON.stringify(values)}` : key;
}

describe("translateMessage", () => {
  it("translates an argument that is itself a key", () => {
    expect(translateMessage(echo, "errors.NOT_FOUND", { what: "debt.one" })).toBe(
      'errors.NOT_FOUND {"what":"Dette"}',
    );
  });

  it("writes amounts and days the reader's way when it knows the locale", () => {
    const sentence = translateMessage(
      echo,
      "debt.repaymentBeforeOpened",
      { outstanding: 6000, day: "2026-09-01", number: 3 },
      "fr",
    );
    expect(sentence).toContain("1 septembre 2026");
    expect(sentence).toMatch(/6\s000/);
    // Not every number is money: a motorcycle stays a motorcycle.
    expect(sentence).toContain('"number":3');
  });

  it("leaves a day that does not exist as it came, rather than throwing", () => {
    expect(translateMessage(echo, "x", { day: "2026-02-30" }, "fr")).toBe('x {"day":"2026-02-30"}');
  });

  it("names the rule's number in a refusal a schema sends with no arguments", () => {
    expect(translateMessage(echo, "validation.pinFormat")).toBe(
      `validation.pinFormat ${JSON.stringify({ pinMinDigits: PIN_MIN_DIGITS, pinMaxDigits: PIN_MAX_DIGITS })}`,
    );
  });

  it("gives each ruled refusal exactly the arguments its message names", () => {
    for (const [key, values] of Object.entries(RULE_ARGUMENTS)) {
      const message = key
        .split(".")
        .reduce<unknown>((tree, part) => (tree as Record<string, unknown>)[part], fr);
      const named = [...String(message).matchAll(/\{(\w+)/g)]
        .map(([, name]) => name)
        .filter((name) => name !== undefined);
      expect([...new Set(named)].sort(), key).toEqual(Object.keys(values).sort());
    }
  });

  it("leaves arguments as they came without a locale", () => {
    expect(translateMessage(echo, "x", { outstanding: 6000 })).toBe('x {"outstanding":6000}');
  });
});

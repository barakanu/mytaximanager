import { describe, expect, it } from "vitest";
import type { CurrencyTerms } from "./amount";
import { EXAMPLE_TERMS } from "../operating-terms";
import { OPERATION } from "../operation";
import { formatMoney, formatMoneyRuns } from "./format";

/** The narrow symbol `Intl` writes for a currency in a language: what a screen shows. */
const symbolOf = (code: string, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: "currency",
    currency: code,
    currencyDisplay: "narrowSymbol",
  })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value;

describe("formatting for a reader", () => {
  it("renders the operating currency, not a hard-coded suffix", () => {
    const own = formatMoney(OPERATION.defaultDailyTarget, OPERATION.currency, "fr");
    expect(own).toContain(symbolOf(OPERATION.currency.code, "fr"));

    const brl = formatMoney(8000, EXAMPLE_TERMS.saoPaulo.currency, "pt-BR");
    expect(brl).toMatch(/80/);
    expect(brl).toMatch(/R\$|BRL/i);

    const jpy = formatMoney(8000, EXAMPLE_TERMS.osaka.currency, "ja");
    expect(jpy).toMatch(/8[,.]?000|8000/);

    const eur = formatMoney(6000, EXAMPLE_TERMS.marseille.currency, "fr");
    expect(eur).toMatch(/60/);
    expect(eur).toMatch(/€|EUR/i);
  });

  it("writes the minus sign, never a hyphen", () => {
    for (const locale of ["fr", "en"]) {
      for (const options of [{}, { signed: true }, { compact: true }]) {
        const text = formatMoney(-469_000, OPERATION.currency, locale, options);
        expect(text).toContain("\u2212");
        expect(text).not.toContain("-");
        const runs = formatMoneyRuns(-469_000, OPERATION.currency, locale, options);
        expect(runs.map((run) => run.text).join("")).not.toContain("-");
      }
    }
  });

  it("writes a negated zero without a sign", () => {
    for (const locale of ["fr", "en"]) {
      const zero = formatMoney(0, OPERATION.currency, locale);
      expect(formatMoney(-0, OPERATION.currency, locale)).toBe(zero);
      expect(formatMoney(-0, OPERATION.currency, locale, { compact: true })).toBe(zero);
      const runs = formatMoneyRuns(-0, OPERATION.currency, locale);
      expect(runs.map((run) => run.text).join("")).not.toMatch(/[-\u2212]/);
    }
  });
});

describe("an amount in runs a line may break between", () => {
  // A currency whose symbol is letters, so a narrow column could break it.
  const lettered = EXAMPLE_TERMS.pegged.currency;
  const letters = symbolOf(lettered.code, "fr");
  const eur = EXAMPLE_TERMS.marseille.currency;

  /** The runs joined back on their gaps, the way a screen draws them. */
  const joined = (runs: ReturnType<typeof formatMoneyRuns>) =>
    runs.map((run) => `${run.gap ? " " : ""}${run.text}`).join("");

  it("keeps the figure whole and puts the gap on the currency in French", () => {
    const runs = formatMoneyRuns(1_208_000, lettered, "fr");
    expect(runs.map((run) => run.kind)).toEqual(["figure", "currency"]);
    expect(runs[0]?.text).toMatch(/^1[\s\u00a0\u202f]208[\s\u00a0\u202f]000$/);
    expect(runs[0]?.gap).toBe(false);
    expect(runs[1]).toMatchObject({ text: letters, gap: true });
  });

  it("puts the gap on the figure when the locale leads with the currency", () => {
    const runs = formatMoneyRuns(1_208_000, lettered, "en");
    expect(runs.map((run) => run.kind)).toEqual(["currency", "figure"]);
    expect(runs[0]).toMatchObject({ text: symbolOf(lettered.code, "en"), gap: false });
    expect(runs[1]).toMatchObject({ text: "1,208,000", gap: true });
  });

  it("leaves a sign glued to what follows it", () => {
    expect(joined(formatMoneyRuns(-120_850, eur, "en"))).toBe(formatMoney(-120_850, eur, "en"));
    expect(joined(formatMoneyRuns(120_850, eur, "en", { signed: true }))).toBe(
      formatMoney(120_850, eur, "en", { signed: true }),
    );
  });

  it("reads back as the formatted string, in every locale and notation", () => {
    const cases: [number, CurrencyTerms, string, { compact?: boolean; signed?: boolean }][] = [
      [1_208_000, lettered, "fr", {}],
      [1_208_000, lettered, "en", {}],
      [114_000, lettered, "fr", { compact: true }],
      [114_000, lettered, "en", { compact: true }],
      [-6000, lettered, "fr", { signed: true }],
      [6000, lettered, "fr", { signed: true }],
      [-120_850, eur, "fr", {}],
      [120_850, eur, "fr", { compact: true }],
      [8000, EXAMPLE_TERMS.osaka.currency, "ja", {}],
      [8000, EXAMPLE_TERMS.saoPaulo.currency, "pt-BR", {}],
    ];
    const plainSpaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
    for (const [amount, currency, locale, options] of cases) {
      expect(plainSpaces(joined(formatMoneyRuns(amount, currency, locale, options)))).toBe(
        plainSpaces(formatMoney(amount, currency, locale, options)),
      );
    }
  });

  it("never breaks inside the figure: a compact suffix stays with its number", () => {
    const runs = formatMoneyRuns(114_000, lettered, "fr", { compact: true });
    expect(runs.filter((run) => run.kind === "figure")).toHaveLength(1);
    expect(runs[0]?.text).toMatch(/^114[\s\u00a0\u202f]?k$/);
  });
});

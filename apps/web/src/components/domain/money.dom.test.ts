import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { OPERATION, formatMoney, formatMoneyRuns } from "@mtm/domain";
import { LOCALES } from "@mtm/platform/i18n";
import { flat, renderInLocale, shownText, spokenText } from "@/test/intl";
import { ForeignMoney, Money, compactHidesDigits } from "./money";

/**
 * An amount on screen: what a reader sees, what a screen reader hears, and the
 * two never disagreeing about the figure.
 *
 * Every expectation is written by `formatMoney` in the fleet's own currency,
 * so these hold for any `OPERATION`: the figures are whole units of it,
 * scaled by its minor-unit exponent.
 */

const UNIT = 10 ** OPERATION.currency.minorUnitExponent;
/** A sum whose compact form drops digits: "588,7 k" for 588 650. */
const HIDING = 588_650 * UNIT;
/** A sum under a thousand, which compacts to itself. */
const WHOLE = 600 * UNIT;

const exact = (amount: number, locale: string, signed = false) =>
  flat(formatMoney(amount, OPERATION.currency, locale, { signed }));
const compact = (amount: number, locale: string) =>
  flat(formatMoney(amount, OPERATION.currency, locale, { compact: true }));

async function mount(props: Parameters<typeof Money>[0], locale: (typeof LOCALES)[number]) {
  const view = await renderInLocale(createElement(Money, props), locale);
  return view.container;
}

describe.each(LOCALES)("an amount, read in %s", (locale) => {
  it("is written exactly as formatMoney writes it, the same for the eye and the ear", async () => {
    const figure = (await mount({ amount: HIDING }, locale)).firstElementChild as HTMLElement;
    expect(shownText(figure)).toBe(exact(HIDING, locale));
    expect(spokenText(figure)).toBe(exact(HIDING, locale));
    expect(figure.getAttribute("title")).toBeNull();
    // The figure and the currency are two runs a line may break between.
    expect(
      [...figure.querySelectorAll<HTMLElement>("[data-run]")].map((run) => run.dataset.run),
    ).toEqual(formatMoneyRuns(HIDING, OPERATION.currency, locale).map((run) => run.kind));
  });

  it("drawn compact, still gives the exact figure to a reader who cannot hover", async () => {
    const figure = (await mount({ amount: HIDING, compact: true }, locale))
      .firstElementChild as HTMLElement;
    expect(compact(HIDING, locale)).not.toBe(exact(HIDING, locale));
    expect(shownText(figure)).toBe(compact(HIDING, locale));
    expect(spokenText(figure)).toBe(exact(HIDING, locale));
    expect(flat(figure.getAttribute("title") ?? "")).toBe(exact(HIDING, locale));
  });

  it("drawn compact, adds nothing when the compact form hides no digit", async () => {
    const figure = (await mount({ amount: WHOLE, compact: true }, locale))
      .firstElementChild as HTMLElement;
    expect(shownText(figure)).toBe(exact(WHOLE, locale));
    expect(spokenText(figure)).toBe(exact(WHOLE, locale));
    expect(figure.getAttribute("title")).toBeNull();
    expect(figure.querySelector(".sr-only")).toBeNull();
  });

  it("fitted to a phone, draws the compact figure and has one figure read, the exact one", async () => {
    const container = await mount({ amount: HIDING, fit: true }, locale);
    const [narrow, wide] = [...container.children] as HTMLElement[];
    // Compact below `lg`, a drawing no reader hears.
    expect(narrow?.className).toContain("lg:hidden");
    expect(narrow?.getAttribute("aria-hidden")).toBe("true");
    expect(shownText(narrow as HTMLElement)).toBe(compact(HIDING, locale));
    // Exact from `lg` up, and always what a reader hears.
    expect(wide?.className).toContain("lg:not-sr-only");
    expect(shownText(wide as HTMLElement)).toBe(exact(HIDING, locale));
    expect(spokenText(container)).toBe(exact(HIDING, locale));
  });

  it("signs a movement, its direction said by the sign in the row's ink", async () => {
    const gain = (await mount({ amount: WHOLE, signed: true }, locale))
      .firstElementChild as HTMLElement;
    expect(shownText(gain)).toBe(exact(WHOLE, locale, true));
    expect(gain.className).not.toMatch(/text-(positive|critical)/);

    const loss = (await mount({ amount: -WHOLE, signed: true }, locale))
      .firstElementChild as HTMLElement;
    expect(shownText(loss)).toBe(exact(-WHOLE, locale, true));
    expect(loss.className).not.toMatch(/text-(positive|critical)/);

    const nothing = (await mount({ amount: 0, signed: true }, locale))
      .firstElementChild as HTMLElement;
    expect(nothing.className).not.toMatch(/text-(positive|critical)/);
  });

  it("left bare, writes the digits alone for a table whose head names the currency", async () => {
    const figure = (await mount({ amount: HIDING, bare: true }, locale))
      .firstElementChild as HTMLElement;
    const digits = formatMoneyRuns(HIDING, OPERATION.currency, locale).find(
      (run) => run.kind === "figure",
    )?.text;
    expect(figure.querySelector('[data-run="currency"]')).toBeNull();
    expect(figure.textContent).toBe(digits);
  });

  it("in another currency, is written in that currency", async () => {
    const euros = { code: "EUR", minorUnitExponent: 2 };
    const view = await renderInLocale(
      createElement(ForeignMoney, { amount: 7_750, currency: euros }),
      locale,
    );
    expect(shownText(view.container)).toBe(flat(formatMoney(7_750, euros, locale)));
  });
});

describe("whether the compact form hides digits", () => {
  it.each(LOCALES)("says so for a sum it rounds, in %s", (locale) => {
    expect(compactHidesDigits(HIDING, locale, OPERATION.currency)).toBe(true);
    expect(compactHidesDigits(-HIDING, locale, OPERATION.currency)).toBe(true);
  });

  it.each(LOCALES)("never for a sum under a thousand, in %s", (locale) => {
    for (const amount of [0, UNIT, WHOLE, 999 * UNIT, -WHOLE]) {
      expect(compactHidesDigits(amount, locale, OPERATION.currency)).toBe(false);
    }
  });
});

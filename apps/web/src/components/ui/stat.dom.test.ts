import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { OPERATION, formatMoney } from "@mtm/domain";
import { LOCALES, createTranslator } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { flat, renderInLocale, shownText } from "@/test/intl";
import { Stat } from "./stat";

/**
 * A headline tile: its exact line is printed under a compact figure exactly
 * when the compact form hides digits — never a repeat of the figure above it,
 * never missing when a phone, which has no pointer to hover the `title`
 * with, has only the tile to read.
 */

const UNIT = 10 ** OPERATION.currency.minorUnitExponent;
const HIDING = 588_650 * UNIT;
const WHOLE = 600 * UNIT;

async function tile(
  locale: (typeof LOCALES)[number],
  props: { amount: number; exact?: number; hint?: string; tone?: "critical" },
) {
  const view = await renderInLocale(
    createElement(Stat, {
      label: "Cash",
      value: createElement(Money, { amount: props.amount, compact: true }),
      ...(props.exact === undefined ? {} : { exact: props.exact }),
      ...(props.hint === undefined ? {} : { hint: props.hint }),
      ...(props.tone === undefined ? {} : { tone: props.tone }),
      "data-testid": "tile",
    }),
    locale,
  );
  return view.container.querySelector('[data-testid="tile"]') as HTMLElement;
}

async function exactLine(locale: (typeof LOCALES)[number], amount: number): Promise<string> {
  const t = await createTranslator(locale, "common");
  return flat(t("exactAmount", { amount: formatMoney(amount, OPERATION.currency, locale) }));
}

describe.each(LOCALES)("a tile, read in %s", (locale) => {
  it("prints the exact amount under a compact figure that hides digits", async () => {
    const stat = await tile(locale, { amount: HIDING, exact: HIDING });
    expect(shownText(stat)).toContain(await exactLine(locale, HIDING));
  });

  it("prints nothing more when the compact figure is already whole", async () => {
    const stat = await tile(locale, { amount: WHOLE, exact: WHOLE });
    expect(shownText(stat)).not.toContain(await exactLine(locale, WHOLE));
    // Label and figure, and no line under them.
    expect(stat.querySelectorAll("p")).toHaveLength(1);
  });

  it("prints no exact line unless asked for one", async () => {
    const stat = await tile(locale, { amount: HIDING });
    expect(shownText(stat)).not.toContain(await exactLine(locale, HIDING));
  });

  it("keeps the hint first, then the exact amount, on the one line under the figure", async () => {
    const stat = await tile(locale, { amount: HIDING, exact: HIDING, hint: "vs last week" });
    const under = stat.querySelectorAll("p")[1] as HTMLElement;
    expect([...under.children].map((line) => flat(line.textContent ?? ""))).toEqual([
      "vs last week",
      await exactLine(locale, HIDING),
    ]);
  });

  it("colours the figure by its tone", async () => {
    const stat = await tile(locale, { amount: -HIDING, tone: "critical" });
    expect(stat.querySelector("p.figure")?.className).toContain("text-critical");
  });
});

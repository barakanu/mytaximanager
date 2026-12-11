import { describe, expect, it } from "vitest";
import { formatMoney } from "@mtm/domain";
import { currencyName, formatAxisValue } from "./axis-format";

const XAF = { code: "XAF", minorUnitExponent: 0 };
const BRL = { code: "BRL", minorUnitExponent: 2 };

describe("formatAxisValue", () => {
  it("writes a compact figure with no currency past a thousand", () => {
    expect(formatAxisValue(588_700, XAF, "fr")).toBe("588,7\u00a0k");
    expect(formatAxisValue(1_200_000, XAF, "fr")).toBe("1,2\u00a0M");
    expect(formatAxisValue(588_700, XAF, "en")).toBe("588.7K");
  });

  it("writes a small figure in full", () => {
    expect(formatAxisValue(600, XAF, "fr")).toBe("600");
    expect(formatAxisValue(0, XAF, "fr")).toBe("0");
  });

  it("reads minor units in the currency's own subdivision", () => {
    // 812.50 reais, stored as centavos.
    expect(formatAxisValue(81_250, BRL, "en")).toBe("812.5");
    expect(formatAxisValue(8_125_000, BRL, "en")).toBe("81.3K");
  });

  it("names the currency the way the figures do", () => {
    // Whatever `Intl` calls the currency in this locale, the caption and the
    // tiles call it the same.
    for (const [currency, locale] of [
      [XAF, "fr"],
      [XAF, "en"],
      [BRL, "en"],
    ] as const) {
      expect(formatMoney(1000, currency, locale)).toContain(currencyName(currency, locale));
    }
    expect(currencyName(XAF, "fr")).not.toBe("");
  });

  it("is the figure `formatMoney` writes, less the currency", () => {
    // The axis and the tile above it read the same number the same way.
    for (const amount of [0, 600, 47_000, 588_700, 1_208_000]) {
      const money = formatMoney(amount, XAF, "fr", { compact: true });
      expect(money.startsWith(formatAxisValue(amount, XAF, "fr"))).toBe(true);
    }
  });
});

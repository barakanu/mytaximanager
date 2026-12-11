import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { OPERATION } from "@mtm/domain";
import { renderInLocale, shownText } from "@/test/intl";
import { Tally, TallyBody } from "@/components/ui/tally";
import { ExpenseBars, ResultAdjustments, negated } from "./result-lines";

/**
 * The two lines between takings less expenses and a period's result, each
 * only when there is something on it; and what a line takes off a sum.
 */

const UNIT = 10 ** OPERATION.currency.minorUnitExponent;

async function adjustments(writtenOff: number, collectedArrears: number) {
  const view = await renderInLocale(
    createElement(Tally, {
      head: { label: "Period", amount: "FCFA" },
      children: createElement(
        TallyBody,
        null,
        createElement(ResultAdjustments, {
          writtenOff,
          collectedArrears,
          withChange: false,
          testIds: { writtenOff: "written-off", collectedArrears: "arrears" },
        }),
      ),
    }),
    "en",
  );
  const find = (testId: string) =>
    view.container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return find;
}

describe("the lines between the expenses and the result", () => {
  it("draws neither when there is nothing on them", async () => {
    const find = await adjustments(0, 0);
    expect(find("written-off")).toBeNull();
    expect(find("arrears")).toBeNull();
  });

  it("takes the advances written off off the sum, and adds the short days brought back", async () => {
    const find = await adjustments(5_000 * UNIT, 2_000 * UNIT);
    // Taken off with the minus sign, never a hyphen.
    expect(shownText(find("written-off")!)).toMatch(/\u2212\s?5[\s,.]?000/);
    expect(shownText(find("arrears")!)).toMatch(/2[\s,.]?000/);
    expect(shownText(find("arrears")!)).not.toMatch(/[-\u2212]/);
  });
});

describe("what a line takes off a sum", () => {
  it("is written with its sign, and a zero with none", () => {
    expect(negated(300)).toBe(-300);
    expect(Object.is(negated(0), 0)).toBe(true);
  });
});

describe("a period's costs by category", () => {
  it("is a bar each, opening the expenses it adds up", async () => {
    const view = await renderInLocale(
      createElement(ExpenseBars, {
        rows: [
          { category: "FUEL", total: 2_500 * UNIT },
          { category: "REPAIR", total: 9_000 * UNIT },
        ],
        hrefOf: (category) => `/expenses?category=${category}`,
      }),
      "en",
    );
    const links = [...view.container.querySelectorAll("a")].map((link) =>
      link.getAttribute("href"),
    );
    expect(links).toEqual(["/expenses?category=FUEL", "/expenses?category=REPAIR"]);
  });
});

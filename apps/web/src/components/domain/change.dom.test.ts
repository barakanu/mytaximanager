import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { OPERATION } from "@mtm/domain";
import { renderInLocale, shownText } from "@/test/intl";
import { Change } from "./change";
import { Plate } from "./plate";
import { RateCell } from "./rate-cell";

/**
 * How a figure moved, in the inks of good and bad news; the motorcycle's
 * plate; a rate with its bar.
 */

const UNIT = 10 ** OPERATION.currency.minorUnitExponent;

async function change(props: {
  current: number;
  before: number | null;
  good: "up" | "down";
  crossesZero?: boolean;
}) {
  const view = await renderInLocale(createElement(Change, props), "en");
  return view.container.querySelector<HTMLElement>("[data-change]");
}

describe("a change against the period before", () => {
  it("is good news when takings rise, in the positive ink, with an arrow up", async () => {
    const element = await change({ current: 1_200 * UNIT, before: 1_000 * UNIT, good: "up" });
    expect(element?.getAttribute("data-change")).toBe("good");
    expect(element?.className).toContain("text-positive");
    expect(shownText(element!)).toContain("+20");
    expect(element?.querySelector("use")?.getAttribute("href")).toContain("arrowUp");
  });

  it("is bad news when expenses rise", async () => {
    const element = await change({ current: 1_200 * UNIT, before: 1_000 * UNIT, good: "down" });
    expect(element?.getAttribute("data-change")).toBe("bad");
    expect(element?.className).toContain("text-critical");
  });

  it("writes a result that crosses zero in money, not in percent", async () => {
    const element = await change({
      current: 500 * UNIT,
      before: -200 * UNIT,
      good: "up",
      crossesZero: true,
    });
    expect(shownText(element!)).not.toContain("%");
  });

  it("says nothing with nothing to compare with, or nothing then and nothing now", async () => {
    expect(await change({ current: 1_000 * UNIT, before: null, good: "up" })).toBeNull();
    expect(await change({ current: 0, before: 0, good: "up" })).toBeNull();
  });

  it("is flat, and quiet, when the figure did not move", async () => {
    const element = await change({ current: 1_000 * UNIT, before: 1_000 * UNIT, good: "up" });
    expect(element?.getAttribute("data-change")).toBe("flat");
    expect(element?.querySelector("svg")).toBeNull();
  });
});

describe("a motorcycle's plate", () => {
  it("shows its number and is heard as the motorcycle", async () => {
    const view = await renderInLocale(createElement(Plate, { number: 3, size: "lg" }), "en");
    const plate = view.container.firstElementChild as HTMLElement;
    expect(shownText(plate)).toBe("3");
    expect(plate.querySelector(".sr-only")?.textContent).toMatch(/3/);
    expect(plate.querySelector(".sr-only")?.textContent).not.toBe("3");
  });
});

describe("a rate in a column of rates", () => {
  it("fills its bar to the rate, and no further than full", async () => {
    const width = async (rate: number | null) => {
      const view = await renderInLocale(createElement(RateCell, { rate, tone: "warning" }), "en");
      return view.container.querySelector<HTMLElement>("[style]")?.style.width;
    };
    expect(await width(60)).toBe("60%");
    expect(await width(140)).toBe("100%");
    expect(await width(null)).toBe("0%");
  });
});

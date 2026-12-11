import { act, createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderInLocale } from "@/test/intl";
import { unmountAll } from "@/test/render";
import { DayPreview } from "./day-preview";

/**
 * The landing's evening: the visitor records the two motorcycles still due,
 * and the preview behaves as the day screen does — the total and the bar
 * follow, the bright button moves to the next card, focus follows it, and
 * "start again" puts the evening back.
 */

afterEach(unmountAll);

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function evening() {
  const { container } = await renderInLocale(createElement(DayPreview), "fr");
  const buttons = () =>
    [...container.querySelectorAll<HTMLButtonElement>("li button")].map((button) => ({
      button,
      bright: button.className.includes("bg-accent"),
    }));
  const total = () => container.querySelector("[aria-live]")!.textContent!.replace(/\s/g, " ");
  const bar = () => container.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow");
  return { container, buttons, total, bar };
}

describe("DayPreview", () => {
  it("opens on two motorcycles handed over and the next one's button bright", async () => {
    const { buttons, total, bar } = await evening();
    expect(total()).toMatch(/^12 000/);
    expect(bar()).toBe("2");
    expect(buttons().map((entry) => entry.bright)).toEqual([true, false]);
  });

  it("moves the total, the bar, the bright button and focus with each tap", async () => {
    const { buttons, total, bar } = await evening();
    await act(async () => buttons()[0]!.button.click());
    await frame();
    expect(total()).toMatch(/^18 000/);
    expect(bar()).toBe("3");
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]!.bright).toBe(true);
    expect(document.activeElement).toBe(buttons()[0]!.button);
  });

  it("says the day is complete once every motorcycle is in, and starts again on demand", async () => {
    const { container, buttons, total, bar } = await evening();
    await act(async () => buttons()[0]!.button.click());
    await act(async () => buttons()[0]!.button.click());
    await frame();
    expect(total()).toMatch(/^24 000/);
    expect(bar()).toBe("4");
    expect(buttons()).toHaveLength(0);
    expect(container.textContent).toContain("Toutes les recettes du jour sont saisies.");
    expect(document.activeElement?.contains(container.querySelector("[aria-live]"))).toBe(true);

    const replay = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Recommencer",
    )!;
    await act(async () => replay.click());
    await frame();
    expect(total()).toMatch(/^12 000/);
    expect(buttons().map((entry) => entry.bright)).toEqual([true, false]);
    expect(document.activeElement).toBe(buttons()[0]!.button);
  });
});

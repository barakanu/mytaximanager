import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderInLocale } from "@/test/intl";
import { PlaceTitle } from "./place-title";

/**
 * A place's screens as the title row of the one on screen: the title first,
 * an `h1`, and the place's other screens after it as links, in the rail's
 * order. A place with one screen has no row.
 */

async function row(href: Parameters<typeof PlaceTitle>[0]["href"]) {
  const view = await renderInLocale(createElement(PlaceTitle, { href, title: "On screen" }), "fr");
  return view.container;
}

describe("a place's title row", () => {
  it("is the screen's title, then its place's other screens in order", async () => {
    const container = await row("/statement");
    expect(container.querySelector("h1")?.textContent).toBe("On screen");
    const links = [...container.querySelectorAll("nav a")].map((link) => link.getAttribute("href"));
    expect(links).toEqual(["/dashboard", "/week", "/performance", "/profitability"]);
    // The title is not one of its own links.
    expect(links).not.toContain("/statement");
  });

  it("names its navigation after the place", async () => {
    const container = await row("/debts");
    expect(container.querySelector("nav")?.getAttribute("aria-label")).toBe("Argent");
  });

  it("is shown on a phone only", async () => {
    const container = await row("/fleet");
    expect((container.firstElementChild as HTMLElement).className).toContain("md:hidden");
  });

  it("is nothing for a place with one screen", async () => {
    expect((await row("/today")).firstElementChild).toBeNull();
  });
});

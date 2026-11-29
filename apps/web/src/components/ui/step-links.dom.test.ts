import { createElement } from "react";
import type { Route } from "next";
import { afterEach, describe, expect, it } from "vitest";
import { render, unmountAll } from "@/test/render";
import { StepLinks } from "./step-links";

/**
 * A step through a calendar: a half that leads somewhere is a named link, and
 * the end of the calendar is a half that is drawn and is not a control.
 */

async function pair(previous: Route | undefined, next: Route | undefined) {
  const view = await render(
    createElement(StepLinks, {
      previous: { href: previous, label: "Previous day", testId: "back" },
      next: { href: next, label: "Next day", testId: "forward" },
    }),
  );
  return view.container;
}

afterEach(unmountAll);

describe("StepLinks", () => {
  it("draws each way as a link named for where it leads", async () => {
    const container = await pair("/week", "/today");

    const back = container.querySelector('[data-testid="back"]')!;
    expect(back.tagName).toBe("A");
    expect(back.getAttribute("href")).toBe("/week");
    expect(back.getAttribute("rel")).toBe("prev");
    // An arrow alone says nothing to a reader who is read the page.
    expect(back.getAttribute("aria-label")).toBe("Previous day");

    const forward = container.querySelector('[data-testid="forward"]')!;
    expect(forward.getAttribute("href")).toBe("/today");
    expect(forward.getAttribute("rel")).toBe("next");
    expect(forward.getAttribute("aria-label")).toBe("Next day");
  });

  it("keeps the half at the end of the calendar, as something that is not a control", async () => {
    const container = await pair("/week", undefined);

    // Not found by the name a test follows a link by…
    expect(container.querySelector('[data-testid="forward"]')).toBeNull();
    // …still drawn, so the pair keeps its width…
    const stop = container.querySelector('[data-testid="forward-stop"]')!;
    expect(stop.tagName).toBe("SPAN");
    // …and nothing a keyboard or a reader's software can land on.
    expect(stop.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it("writes the period it steps through between the two ways, and nothing when given none", async () => {
    const week: Route = "/week";
    const view = await render(
      createElement(StepLinks, {
        previous: { href: week, label: "Previous week", testId: "back" },
        next: { href: undefined, label: "Next week", testId: "forward" },
        period: "28 September – 2 October",
      }),
    );
    const parts = [...view.container.firstElementChild!.children];
    expect(parts).toHaveLength(3);
    expect(parts[0]?.getAttribute("data-testid")).toBe("back");
    expect(parts[1]?.textContent).toBe("28 September – 2 October");
    // Words, not a control: the arrows are what a finger follows.
    expect(parts[1]?.tagName).toBe("SPAN");
    expect(parts[2]?.getAttribute("data-testid")).toBe("forward-stop");

    const bare = await pair("/week", "/today");
    expect(bare.firstElementChild!.children).toHaveLength(2);
  });
});

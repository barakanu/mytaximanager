import { Fragment, act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { render, unmountAll } from "@/test/render";
import { LiveFields } from "./live-fields";

/**
 * A form's fields before and after React takes them over: held still in the
 * server's HTML, released by the hydration, never held when mounted in the
 * browser.
 */

const fields = () =>
  createElement(LiveFields, {
    className: "flex flex-col",
    children: createElement(
      Fragment,
      null,
      createElement("input", { name: "amount", defaultValue: "" }),
      createElement("button", { type: "submit" }, "Save"),
    ),
  });

afterEach(unmountAll);

describe("LiveFields", () => {
  it("is held still in the server's HTML, and says so", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(fields());
    const fieldset = container.querySelector("fieldset")!;

    // Nothing inside can be focused, typed in or pressed…
    expect(fieldset.hasAttribute("inert")).toBe(true);
    // …and whatever asks whether its controls can be used is told they cannot.
    expect(fieldset.getAttribute("aria-disabled")).toBe("true");
    // Not `disabled`: that would draw every control greyed until the scripts arrive.
    expect(fieldset.disabled).toBe(false);
    expect(fieldset.className).toContain("flex flex-col");
  });

  it("is released once React has taken the form over", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(fields());
    document.body.append(container);
    const fieldset = container.querySelector("fieldset")!;

    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, fields());
    });

    // The same element, not a new one: the server's HTML was kept.
    expect(container.querySelector("fieldset")).toBe(fieldset);
    expect(fieldset.hasAttribute("inert")).toBe(false);
    expect(fieldset.hasAttribute("aria-disabled")).toBe(false);

    await act(async () => root?.unmount());
    container.remove();
  });

  it("is never held when the form is mounted in the browser", async () => {
    const view = await render(fields());
    const fieldset = view.container.querySelector("fieldset")!;
    expect(fieldset.hasAttribute("inert")).toBe(false);
    expect(fieldset.hasAttribute("aria-disabled")).toBe(false);
  });
});

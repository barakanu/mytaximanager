import { describe, expect, it } from "vitest";
import { wrapFocus } from "./focus-trap";

describe("keeping Tab inside the navigation sheet", () => {
  const sheet = "sheet";
  const items = ["close", "today", "settings", "sign-out"];

  it("goes from the last control back to the first", () => {
    expect(wrapFocus(items, "sign-out", false, sheet)).toBe("close");
  });

  it("goes from the first control back to the last on Shift+Tab", () => {
    expect(wrapFocus(items, "close", true, sheet)).toBe("sign-out");
  });

  it("lets the browser move focus between controls in the middle", () => {
    expect(wrapFocus(items, "today", false, sheet)).toBeNull();
    expect(wrapFocus(items, "settings", true, sheet)).toBeNull();
  });

  it("enters the sheet from the sheet itself, in the direction asked", () => {
    expect(wrapFocus(items, sheet, false, sheet)).toBe("close");
    expect(wrapFocus(items, sheet, true, sheet)).toBe("sign-out");
  });

  it("brings focus back when it has escaped to the page behind", () => {
    expect(wrapFocus(items, "page-link", false, sheet)).toBe("close");
    expect(wrapFocus(items, null, true, sheet)).toBe("sign-out");
  });

  it("holds focus on the sheet when there is nothing to land on", () => {
    expect(wrapFocus([], null, false, sheet)).toBe(sheet);
  });
});

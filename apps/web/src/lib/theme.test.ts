import { describe, expect, it } from "vitest";
import { parseThemePreference, themeAttribute, themeCookie } from "./theme";

describe("a device's theme preference", () => {
  it("reads only the two explicit choices, and everything else as the system's", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    for (const value of [undefined, null, "", "system", "LIGHT", "sepia"]) {
      expect(parseThemePreference(value)).toBe("system");
    }
  });

  it("puts an attribute on the page only for an explicit choice", () => {
    expect(themeAttribute("light")).toBe("light");
    expect(themeAttribute("dark")).toBe("dark");
    expect(themeAttribute("system")).toBeUndefined();
  });

  it("stores a choice for a year and clears it for the system's", () => {
    expect(themeCookie("light", true)).toBe(
      "mtm-theme=light; Max-Age=31536000; Path=/; SameSite=Lax; Secure",
    );
    expect(themeCookie("system", false)).toBe("mtm-theme=; Max-Age=0; Path=/; SameSite=Lax");
  });
});

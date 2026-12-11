import { describe, expect, it } from "vitest";
import { SETTINGS_GROUPS, sectionsForManager } from "./sections";

describe("the settings map", () => {
  it("shows the accounts, the operation and the alerts to a manager only", () => {
    const partner = sectionsForManager(false).map((section) => section.href);
    const manager = sectionsForManager(true).map((section) => section.href);

    expect(partner).not.toContain("/settings/accounts");
    expect(partner).not.toContain("/settings/activity");
    expect(partner).not.toContain("/settings/operation");
    expect(partner).not.toContain("/settings/alerts");
    expect(manager).toEqual(
      expect.arrayContaining([
        "/settings/accounts",
        "/settings/activity",
        "/settings/operation",
        "/settings/alerts",
      ]),
    );
    // Everything a partner sees, a manager sees too, in the same order.
    expect(manager.filter((href) => partner.includes(href))).toEqual(partner);
  });

  it("lists each group's rows together, in the order of the groups", () => {
    const groups = SETTINGS_GROUPS.map((group) => group.key);
    const order = sectionsForManager(true).map((section) => groups.indexOf(section.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order)).toEqual(new Set([0, 1, 2]));
    // A partner sets nothing of the fleet's.
    expect(sectionsForManager(false).some((section) => section.group === "fleet")).toBe(false);
  });
});

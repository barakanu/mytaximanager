import { describe, expect, it } from "vitest";
import { membersOf, Role } from "@mtm/domain";
import fr from "@mtm/platform/i18n/messages/fr.json";
import {
  MENU_ICON,
  currentLabelKey,
  currentPlace,
  destinationsFor,
  placesFor,
} from "./destinations";

const nav = fr.nav as Record<string, string>;

describe("the phone's bottom bar", () => {
  it("names every place with a key the catalogue holds, short enough for a fifth of a phone", () => {
    for (const role of membersOf(Role)) {
      for (const place of placesFor(role)) {
        expect(nav[place.titleKey]).toBeTypeOf("string");
        // Five tabs across 390 pixels clip at about eleven characters.
        expect(nav[place.titleKey]?.length, place.titleKey).toBeLessThanOrEqual(11);
      }
    }
  });

  it("holds four places for every role, the menu being the fifth", () => {
    for (const role of membersOf(Role)) expect(placesFor(role)).toHaveLength(4);
  });

  it("leads a manager to the day first, and a partner to the reports", () => {
    const firsts = (role: Role) => placesFor(role).map((place) => place.items[0]!.href);
    for (const role of ["MANAGER", "MANAGER_PARTNER"] as const) {
      expect(firsts(role)).toEqual(["/today", "/cashbook", "/fleet", "/dashboard"]);
    }
    expect(firsts("PARTNER")).toEqual(["/dashboard", "/cashbook", "/fleet", "/today"]);
  });

  it("draws the menu with an icon no place uses", () => {
    for (const role of membersOf(Role)) {
      expect(placesFor(role).map((place) => place.icon)).not.toContain(MENU_ICON);
    }
  });
});

describe("the places", () => {
  it("name every place and every screen in the catalogue", () => {
    for (const role of membersOf(Role)) {
      for (const place of placesFor(role)) {
        expect(nav[place.titleKey], place.titleKey).toBeTypeOf("string");
        for (const item of place.items)
          expect(nav[item.labelKey], item.labelKey).toBeTypeOf("string");
      }
    }
  });

  it("hold the day, the money, the fleet and the reports", () => {
    const screens = placesFor("MANAGER").map((place) => [
      place.titleKey,
      place.items.map((item) => item.href),
    ]);
    expect(screens).toEqual([
      ["dailySection", ["/today"]],
      ["moneySection", ["/cashbook", "/expenses", "/debts", "/capital", "/closing"]],
      ["fleetSection", ["/fleet", "/drivers", "/tasks", "/logbook"]],
      ["reportsSection", ["/dashboard", "/week", "/statement", "/performance", "/profitability"]],
    ]);
    expect(placesFor("MANAGER_PARTNER")).toEqual(placesFor("MANAGER"));
  });

  it("give a partner the same screens, the reports first and the day last", () => {
    expect(placesFor("PARTNER").map((place) => place.titleKey)).toEqual([
      "reportsSection",
      "moneySection",
      "fleetSection",
      "dailySection",
    ]);
    expect(new Set(destinationsFor("PARTNER"))).toEqual(new Set(destinationsFor("MANAGER")));
  });

  it("list every screen once", () => {
    for (const role of membersOf(Role)) {
      const hrefs = destinationsFor(role).map((item) => item.href);
      expect(new Set(hrefs).size).toBe(hrefs.length);
    }
  });

  it("let a partner open today's takings and the closing, read-only", () => {
    const hrefs = destinationsFor("PARTNER").map((item) => item.href);
    expect(hrefs).toContain("/today");
    expect(hrefs).toContain("/closing");
  });

  it("reach the accounts through the settings hub rather than a screen of their own", () => {
    for (const role of membersOf(Role)) {
      expect(destinationsFor(role).map((item) => item.href)).not.toContain("/settings/accounts");
    }
    expect(currentLabelKey("MANAGER", "/settings/accounts")).toBe("settings");
    expect(currentLabelKey("MANAGER", "/settings/activity")).toBe("settings");
  });
});

describe("where a path belongs", () => {
  it("names a page nested under a screen after that screen", () => {
    expect(currentLabelKey("MANAGER", "/tasks/new")).toBe("tasks");
    expect(currentLabelKey("PARTNER", "/logbook/abc")).toBe("logbook");
    expect(currentLabelKey("MANAGER", "/fleet/abc")).toBe("fleet");
    expect(currentLabelKey("MANAGER", "/expenses/new")).toBe("expenses");
  });

  it("names a record's page after the screen it belongs to", () => {
    expect(currentLabelKey("MANAGER", "/revenues/abc")).toBe("today");
    expect(currentLabelKey("PARTNER", "/payouts/abc")).toBe("capital");
    expect(currentLabelKey("PARTNER", "/transfers/abc")).toBe("cashbook");
    expect(currentLabelKey("MANAGER", "/cash-counts/abc")).toBe("cashbook");
  });

  it("marks the place a screen, a nested page or a record belongs to", () => {
    expect(currentPlace("MANAGER", "/week")?.titleKey).toBe("reportsSection");
    expect(currentPlace("MANAGER", "/drivers/abc")?.titleKey).toBe("fleetSection");
    expect(currentPlace("PARTNER", "/contributions/abc")?.titleKey).toBe("moneySection");
    expect(currentPlace("MANAGER", "/revenues/abc")?.titleKey).toBe("dailySection");
    expect(currentPlace("MANAGER", "/settings/profile")).toBeNull();
  });

  it("has nothing to say for a path outside the application", () => {
    expect(currentLabelKey("MANAGER", "/privacy")).toBeNull();
    expect(currentPlace("MANAGER", "/privacy")).toBeNull();
  });
});

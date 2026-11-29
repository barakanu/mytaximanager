import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { entityHref } from "./entity-link";

describe("where a named entity leads", () => {
  it("opens a motorcycle, a driver and a debt on their own pages", () => {
    expect(entityHref({ kind: "motorcycle", id: "m-1", number: 7 })).toBe("/fleet/m-1");
    expect(entityHref({ kind: "driver", id: "d-1", name: "Curie" })).toBe("/drivers/d-1");
    expect(entityHref({ kind: "debt", id: "b-1", label: "Garage" })).toBe("/debts/b-1");
  });

  it("opens a day on the day's screen", () => {
    expect(entityHref({ kind: "day", day: toBusinessDay("2026-09-07") })).toBe(
      "/today?day=2026-09-07",
    );
  });

  it("opens a partner on their line of the capital, which every role can read", () => {
    const href = entityHref({ kind: "partner", id: "p-1", name: "Noether" });
    expect(href).toBe("/capital#partner-p-1");
    expect(href).not.toContain("/settings/accounts");
  });

  it("keeps an id in one segment, whatever it holds", () => {
    expect(entityHref({ kind: "driver", id: "a/b", name: null })).toBe("/drivers/a%2Fb");
  });
});

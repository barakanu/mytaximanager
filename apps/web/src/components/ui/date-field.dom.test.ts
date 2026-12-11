import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_FLEET_SETTINGS, OPERATION, toBusinessDay } from "@mtm/domain";
import { adoptFleetTerms, fleetTermsOf } from "@/lib/fleet-terms";
import { renderInLocale } from "@/test/intl";
import { DateField } from "./date-field";

/**
 * The one date control: its ceiling is the fleet's today, and its floor the
 * activity's first day, read from the fleet's terms so no form spells it.
 */

const TODAY = toBusinessDay("2026-09-15");
const START = toBusinessDay("2025-03-01");

async function input(props: Omit<Parameters<typeof DateField>[0], "today">) {
  const view = await renderInLocale(createElement(DateField, { today: TODAY, ...props }), "fr");
  return view.container.querySelector("input")!;
}

afterEach(() => adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, null)));

describe("the date field", () => {
  it("runs from the activity's first day to today", async () => {
    adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, START));
    const field = await input({ name: "date" });
    expect(field.min).toBe(START);
    expect(field.max).toBe(TODAY);
  });

  it("keeps a later floor of its own, and yields to the first day over an earlier one", async () => {
    adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, START));
    expect((await input({ name: "a", min: toBusinessDay("2026-01-10") })).min).toBe("2026-01-10");
    expect((await input({ name: "b", min: toBusinessDay("2000-01-01") })).min).toBe(START);
  });

  it("has no floor for a plan or a date that is not the business's own", async () => {
    adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, START));
    expect((await input({ name: "due", plan: true })).min).toBe("");
    expect((await input({ name: "issued", beforeActivity: true })).min).toBe("");
  });

  it("has none either before the first day has been read", async () => {
    expect((await input({ name: "date" })).min).toBe("");
  });
});

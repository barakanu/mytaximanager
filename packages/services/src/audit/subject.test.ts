import { describe, expect, it } from "vitest";
import { accessSubject } from "./subject";

const ID = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

describe("accessSubject", () => {
  it("names the fiche an address opens, papers included", () => {
    expect(accessSubject(`/fleet/${ID}/papers`)).toEqual({
      entityType: "Motorcycle",
      entityId: ID,
    });
    expect(accessSubject(`/drivers/${ID}`)).toEqual({ entityType: "Driver", entityId: ID });
    expect(accessSubject(`/settings/accounts/${ID}`)).toEqual({
      entityType: "User",
      entityId: ID,
    });
    expect(accessSubject(`/cash-counts/${ID}`)).toEqual({ entityType: "CashCount", entityId: ID });
  });

  it("keeps a list, a day and an export as the screen they are", () => {
    expect(accessSubject("/today")).toEqual({ entityType: "Screen", entityId: "/today" });
    expect(accessSubject("/cashbook?from=2026-10-01&to=2026-10-09")).toEqual({
      entityType: "Screen",
      entityId: "/cashbook?from=2026-10-01&to=2026-10-09",
    });
    expect(accessSubject("/drivers/new")).toEqual({
      entityType: "Screen",
      entityId: "/drivers/new",
    });
    expect(accessSubject("")).toEqual({ entityType: "Screen", entityId: "" });
    expect(accessSubject("/")).toEqual({ entityType: "Screen", entityId: "/" });
    expect(accessSubject("/settings/accounts")).toEqual({
      entityType: "Screen",
      entityId: "/settings/accounts",
    });
    expect(accessSubject(`/constructor/${ID}`)).toEqual({
      entityType: "Screen",
      entityId: `/constructor/${ID}`,
    });
    const long = `/${"a".repeat(240)}`;
    expect(accessSubject(long).entityId).toHaveLength(200);
  });
});

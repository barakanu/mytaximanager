import { describe, expect, it } from "vitest";
import type { ActivityEvent, AuditEntityType } from "@mtm/services";
import fr from "@mtm/platform/i18n/messages/fr.json";
import { activityHref } from "./activity-href";

const _entityLabels: Record<AuditEntityType, string> = fr.history.entity;
void _entityLabels;

const occurredAt = new Date("2026-10-03T12:00:00.000Z");
const actor = { id: "viewer", name: "Ada" };

function audit(
  entityType: Extract<ActivityEvent, { kind: "audit" }>["entityType"],
  extra: Partial<Extract<ActivityEvent, { kind: "audit" }>> = {},
): ActivityEvent {
  return {
    id: "a:11111111-1111-7111-8111-111111111111",
    occurredAt,
    actor,
    kind: "audit",
    action: "CREATE",
    entityType,
    entityId: "22222222-2222-7222-8222-222222222222",
    lineageId: null,
    motorcycleId: "33333333-3333-7333-8333-333333333333",
    driverId: "44444444-4444-7444-8444-444444444444",
    actorRole: null,
    ipAddress: null,
    userAgent: null,
    exportDataset: null,
    viewPath: null,
    refusalResult: null,
    account: null,
    ...extra,
  };
}

describe("activityHref", () => {
  it("opens a connection on the account, and one's own on the profile", () => {
    const event: ActivityEvent = {
      id: "c:11111111-1111-7111-8111-111111111111",
      occurredAt,
      actor,
      kind: "connection",
      connectionKind: "SIGN_IN",
      accountId: "55555555-5555-7555-8555-555555555555",
      actorRole: null,
      ipAddress: null,
      userAgent: null,
    };
    expect(activityHref(event, "viewer")).toBe(
      "/settings/accounts/55555555-5555-7555-8555-555555555555",
    );
    expect(activityHref({ ...event, accountId: "viewer" }, "viewer")).toBe("/settings/profile");
  });

  it("opens money, fleet and settings acts on their pages", () => {
    expect(activityHref(audit("Revenue"), "viewer")).toBe(
      "/revenues/22222222-2222-7222-8222-222222222222",
    );
    expect(activityHref(audit("MotorcyclePaper"), "viewer")).toBe(
      "/fleet/33333333-3333-7333-8333-333333333333/papers",
    );
    expect(activityHref(audit("DriverPaper"), "viewer")).toBe(
      "/drivers/44444444-4444-7444-8444-444444444444/papers",
    );
    expect(activityHref(audit("DriverSuspension"), "viewer")).toBe(
      "/drivers/44444444-4444-7444-8444-444444444444",
    );
    expect(activityHref(audit("User"), "viewer")).toBe(
      "/settings/accounts/22222222-2222-7222-8222-222222222222",
    );
    expect(activityHref(audit("User", { entityId: "viewer" }), "viewer")).toBe("/settings/profile");
    expect(activityHref(audit("Operation"), "viewer")).toBe("/settings/operation");
    expect(activityHref(audit("PeriodClosing"), "viewer")).toBe("/closing");
    expect(activityHref(audit("LedgerGroup"), "viewer")).toBe(
      "/transfers/22222222-2222-7222-8222-222222222222",
    );
  });

  it("leaves a paper without a motorcycle as a row that opens nothing", () => {
    expect(activityHref(audit("MotorcyclePaper", { motorcycleId: null }), "viewer")).toBeNull();
    expect(activityHref(audit("DriverPaper", { driverId: null }), "viewer")).toBeNull();
    expect(activityHref(audit("Attachment"), "viewer")).toBeNull();
    expect(activityHref(audit("PlatformSettings"), "viewer")).toBeNull();
  });

  it("opens a recorded screen on its page, and a sign-in that named nobody nowhere", () => {
    expect(activityHref(audit("Screen", { entityId: "/" }), "viewer")).toBe("/");
    expect(
      activityHref(audit("Screen", { entityId: "/settings/activity?from=2026-01-01" }), "viewer"),
    ).toBe("/settings/activity");
    expect(
      activityHref(audit("Screen", { entityId: "//example.test/phish" }), "viewer"),
    ).toBeNull();
    expect(activityHref(audit("Screen", { entityId: "/cash book" }), "viewer")).toBeNull();
    expect(
      activityHref(audit("Screen", { entityId: "https://example.test" }), "viewer"),
    ).toBeNull();
    expect(
      activityHref(audit("User", { entityId: "00000000-0000-0000-0000-000000000000" }), "viewer"),
    ).toBeNull();
  });
});

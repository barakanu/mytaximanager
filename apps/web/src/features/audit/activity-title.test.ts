import { describe, expect, it } from "vitest";
import fr from "@mtm/platform/i18n/messages/fr.json";
import type { AuditAction } from "@mtm/domain";
import type { ActivityEvent, AuditEntityType } from "@mtm/services";
import type { MessageKey } from "@mtm/platform/i18n";
import { enumLabel } from "@mtm/platform/i18n";
import { actTitle, refusalLabel, screenSubject } from "./activity-title";

function leaf(tree: unknown, path: string): string {
  let current: unknown = tree;
  for (const part of path.split(".")) {
    if (current == null || typeof current !== "object" || !(part in current)) {
      throw new Error(`Missing message at "${path}"`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "string") throw new Error(`Message "${path}" is not a string`);
  return current;
}

function translate(key: MessageKey, values?: Record<string, string>): string {
  let message = leaf(fr, key);
  if (values) {
    for (const [name, value] of Object.entries(values)) {
      message = message.replaceAll(`{${name}}`, value);
    }
  }
  return message;
}

const labelEnum = (namespace: "auditAction", value: AuditAction) =>
  enumLabel(translate, namespace, value);

const occurredAt = new Date("2026-10-09T12:00:00.000Z");

function view(
  extra: Partial<Extract<ActivityEvent, { kind: "audit" }>> = {},
): Extract<ActivityEvent, { kind: "audit" }> {
  return {
    id: "a:11111111-1111-7111-8111-111111111111",
    occurredAt,
    actor: { id: "viewer", name: "Ada" },
    kind: "audit",
    action: "VIEW",
    entityType: "Screen",
    entityId: "/settings/activity",
    lineageId: null,
    motorcycleId: null,
    driverId: null,
    actorRole: "MANAGER",
    ipAddress: null,
    userAgent: null,
    exportDataset: null,
    viewPath: "/settings/activity",
    refusalResult: null,
    account: null,
    ...extra,
  };
}

describe("screenSubject", () => {
  it("names a settings page and a place in the bar", () => {
    expect(screenSubject("/settings/activity", translate)).toBe(fr.settings.activity);
    expect(screenSubject("/today", translate)).toBe(fr.nav.today);
    expect(screenSubject("/cashbook?account=CASH", translate)).toBe(fr.nav.cashbook);
  });

  it("falls back to the generic screen for an unknown path", () => {
    expect(screenSubject("/nowhere-yet", translate)).toBe(fr.history.entity.Screen);
  });
});

describe("actTitle", () => {
  it("names a viewed screen by its everyday name, not as Screen", () => {
    expect(actTitle(view(), translate, labelEnum)).toBe(
      `${fr.auditAction.VIEW} — ${fr.settings.activity}`,
    );
  });

  it("names a viewed fiche by its entity when no path was stored", () => {
    expect(
      actTitle(
        view({
          entityType: "Driver",
          entityId: "55555555-5555-7555-8555-555555555555",
          viewPath: null,
        }),
        translate,
        labelEnum,
      ),
    ).toBe(`${fr.auditAction.VIEW} — ${fr.history.entity.Driver}`);
  });

  it("names a viewed fiche by its entity, not by the place its path lies under", () => {
    const id = "55555555-5555-7555-8555-555555555555";
    const fiche = (entityType: AuditEntityType, viewPath: string) =>
      actTitle(view({ entityType, entityId: id, viewPath }), translate, labelEnum);
    expect(fiche("Revenue", `/revenues/${id}`)).toBe(
      `${fr.auditAction.VIEW} — ${fr.history.entity.Revenue}`,
    );
    expect(fiche("User", `/settings/accounts/${id}`)).toBe(
      `${fr.auditAction.VIEW} — ${fr.history.entity.User}`,
    );
    expect(fiche("Attachment", `/attachments/${id}`)).toBe(
      `${fr.auditAction.VIEW} — ${fr.history.entity.Attachment}`,
    );
  });
});

describe("refusalLabel", () => {
  it("names a known refusal and ignores an unknown one", () => {
    expect(refusalLabel("mismatch", translate)).toBe(fr.history.refusal.mismatch);
    expect(refusalLabel("no-code", translate)).toBe(fr.history.refusal["no-code"]);
    expect(refusalLabel("other", translate)).toBeNull();
    expect(refusalLabel(null, translate)).toBeNull();
  });
});

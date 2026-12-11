import { AuditAction, Role } from "@mtm/domain";
import type { ActivityEvent, AuditEntityType, Dataset } from "@mtm/services";
import type { MessageKey } from "@mtm/platform/i18n";
import { EXPORT_LABEL_KEYS } from "@/features/reporting/export-labels";
import { currentLabelKey } from "@/components/navigation/destinations";

/**
 * How an activity row is titled: the act, and what it was done to when the
 * verb alone would not say.
 *
 * Pure, so a title can be held without mounting the journal. A VIEW of a
 * fiche names the fiche, of a known screen that screen; a refusal names why
 * the door stayed shut.
 */

const ENTITY_LABEL = {
  Motorcycle: "history.entity.Motorcycle",
  MotorcyclePaper: "history.entity.MotorcyclePaper",
  DriverPaper: "history.entity.DriverPaper",
  Driver: "history.entity.Driver",
  Assignment: "history.entity.Assignment",
  Debt: "history.entity.Debt",
  Expense: "history.entity.Expense",
  Revenue: "history.entity.Revenue",
  Contribution: "history.entity.Contribution",
  Repayment: "history.entity.Repayment",
  Sale: "history.entity.Sale",
  Payout: "history.entity.Payout",
  CashCount: "history.entity.CashCount",
  LedgerGroup: "history.entity.LedgerGroup",
  User: "history.entity.User",
  Fleet: "history.entity.Fleet",
  Operation: "history.entity.Operation",
  FleetSettings: "history.entity.FleetSettings",
  Attachment: "history.entity.Attachment",
  PeriodClosing: "history.entity.PeriodClosing",
  Task: "history.entity.Task",
  LogEntry: "history.entity.LogEntry",
  MotorcycleStandDown: "history.entity.MotorcycleStandDown",
  MotorcycleTerms: "history.entity.MotorcycleTerms",
  DriverSuspension: "history.entity.DriverSuspension",
  WorkingWeek: "history.entity.WorkingWeek",
  SubscriptionPayment: "history.entity.SubscriptionPayment",
  Invitation: "history.entity.Invitation",
  PlatformSettings: "history.entity.PlatformSettings",
  Screen: "history.entity.Screen",
} as const satisfies Record<AuditEntityType, MessageKey>;

/**
 * The acts named by a verb alone, which say nothing until they are given
 * their object: a creation of what, a correction of what. The others — a
 * password changed, a period closed — name their object themselves.
 */
const NAMED_WITH_ITS_OBJECT: ReadonlySet<AuditAction> = new Set([
  AuditAction.CREATE,
  AuditAction.UPDATE,
  AuditAction.DELETE,
  AuditAction.VOID,
  AuditAction.CORRECT,
  AuditAction.REVERT,
  AuditAction.ANONYMIZE,
  AuditAction.DEACTIVATE,
  AuditAction.REACTIVATE,
  AuditAction.VIEW,
  AuditAction.EXPORT,
]);

const REFUSAL_KEYS = {
  unknown: "history.refusal.unknown",
  mismatch: "history.refusal.mismatch",
  disabled: "history.refusal.disabled",
  "temporary-expired": "history.refusal.temporary-expired",
  "no-code": "history.refusal.no-code",
  inactive: "history.refusal.inactive",
} as const satisfies Record<string, MessageKey>;

const SETTINGS_SCREEN: Readonly<Record<string, MessageKey>> = {
  "/settings": "nav.settings",
  "/settings/activity": "settings.activity",
  "/settings/accounts": "settings.accounts",
  "/settings/operation": "settings.operation",
  "/settings/alerts": "settings.alerts",
  "/settings/profile": "settings.profile",
  "/settings/privacy": "settings.privacy",
  "/settings/appearance": "settings.appearance",
  "/settings/notifications": "settings.notificationsPage",
  "/settings/security": "settings.security",
  "/settings/fleet": "settings.fleetProfile",
  "/settings/fleets": "settings.fleets",
  "/settings/setup": "settings.setupTitle",
};

/** A translator narrowed to what a title needs: a key, and its values. */
export type Translate = (key: MessageKey, values?: Record<string, string>) => string;
type EnumLabel = (namespace: "auditAction", value: AuditAction) => string;

function entityLabel(entityType: AuditEntityType, t: Translate): string {
  return t(ENTITY_LABEL[entityType]);
}

/** The file a books export took, named as its link names it; null for any other act. */
function exportedFile(dataset: string | null): MessageKey | null {
  if (dataset === null || !Object.hasOwn(EXPORT_LABEL_KEYS, dataset)) return null;
  return EXPORT_LABEL_KEYS[dataset as Dataset];
}

/**
 * A path's everyday name: a settings page, a place in the bar, or the
 * generic "screen" when none matches.
 */
export function screenSubject(path: string, t: Translate): string {
  const pathname = (path.split("?")[0] ?? path).replace(/\/$/, "") || "/";
  const settings = SETTINGS_SCREEN[pathname];
  if (settings) return t(settings);

  const navKey = currentLabelKey(Role.MANAGER, pathname);
  if (navKey) return t(`nav.${navKey}` as MessageKey);

  // A nested settings page shares the hub's name when no key of its own.
  if (pathname.startsWith("/settings/")) return t("nav.settings");

  return t("history.entity.Screen");
}

/** Why a door stayed shut, when the act stored a known result. */
export function refusalLabel(result: string | null, t: Translate): string | null {
  if (result === null || !Object.hasOwn(REFUSAL_KEYS, result)) return null;
  return t(REFUSAL_KEYS[result as keyof typeof REFUSAL_KEYS]);
}

/** What was done, with its object when the verb alone would not say. */
export function actTitle(
  event: Extract<ActivityEvent, { kind: "audit" }>,
  t: Translate,
  enumLabel: EnumLabel,
): string {
  const act = enumLabel("auditAction", event.action);
  if (!NAMED_WITH_ITS_OBJECT.has(event.action)) return act;

  // A fiche opened is named as the fiche: its path also lies under a place
  // ("/revenues/…" is the day's), which would name the place instead.
  if (event.action === AuditAction.VIEW && event.entityType === "Screen") {
    const subject = screenSubject(event.viewPath ?? event.entityId, t);
    return t("cashbook.movementOf", { kind: act, subject });
  }

  const file = exportedFile(event.exportDataset);
  return t("cashbook.movementOf", {
    kind: act,
    subject: file ? t(file) : entityLabel(event.entityType, t),
  });
}

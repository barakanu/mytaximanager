import "server-only";

import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  Account,
  DayKind,
  DebtType,
  DriverStatus,
  ExpenseCategory,
  LedgerEntryKind,
  LogEntryKind,
  MotorcycleStatus,
  PaperKind,
  DriverPaperKind,
  RevenueType,
  Role,
  ShortfallReason,
  StandDownReason,
  TaskRecurrence,
  TaskStatus,
  isMemberOf,
  rateText,
  timeOfDayText,
} from "@mtm/domain";
import {
  type AuditEntityType,
  type HistoryEvent,
  asksForPasswordToRevert,
  isRecentlyReauthenticated,
  isRevertible,
  systemReasonOf,
} from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EmptyState } from "@/components/ui/page";
import {
  type EnumField,
  asSnapshot,
  auditFieldKind,
  changedFields,
  enumFieldOf,
  snapshotDay,
} from "@/features/audit/history-rules";
import { RevertForm } from "@/features/audit/revert-form";
import {
  LOCALE_LABELS,
  type MessageKey,
  type NamespaceKey,
  enumLabel,
  isSupportedLocale,
} from "@mtm/platform/i18n";
import fr from "@mtm/platform/i18n/messages/fr.json";
import { formatDay } from "@/lib/day";
import { accountName } from "@/lib/names";
import { readCurrentUser } from "@/lib/session";

type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;
type Formatter = Awaited<ReturnType<typeof getFormatter>>;

/** What the application itself did, in the words of the trail. */
const SYSTEM_REASONS = {
  driverAnonymized: "history.systemReason.driverAnonymized",
  operatingTermsAligned: "history.systemReason.operatingTermsAligned",
  paperRenewed: "history.systemReason.paperRenewed",
  becameDated: "history.systemReason.becameDated",
  rodeOnItsFirstDay: "history.systemReason.rodeOnItsFirstDay",
  activityStartDerived: "history.systemReason.activityStartDerived",
  fleetProfileChanged: "history.systemReason.fleetProfileChanged",
  paymentConfirmed: "history.systemReason.paymentConfirmed",
  paymentRejected: "history.systemReason.paymentRejected",
  paymentVoided: "history.systemReason.paymentVoided",
  paymentWithdrawn: "history.systemReason.paymentWithdrawn",
  trialExtended: "history.systemReason.trialExtended",
  fleetSuspended: "history.systemReason.fleetSuspended",
  fleetReopened: "history.systemReason.fleetReopened",
  invitationRevoked: "history.systemReason.invitationRevoked",
  invitationAccepted: "history.systemReason.invitationAccepted",
  mfaRequired: "history.systemReason.mfaRequired",
  platformProfileChanged: "history.systemReason.platformProfileChanged",
  passkeysRequired: "history.systemReason.passkeysRequired",
} as const satisfies Record<NonNullable<ReturnType<typeof systemReasonOf>>, MessageKey>;

/**
 * Who changed what, when, and why — with a restore for changes that still
 * carry a prior state.
 *
 * One panel for every fiche: money corrections and master-data UPDATEs share
 * the same trail, so a manager reading a revenue and a motorcycle learns the
 * same vocabulary.
 *
 * Drawn on the server, from the service's own rows: only the restore, which
 * holds a form's state, is a client component. What may be restored, which
 * fields are shown and which are money is decided in `history-rules.ts`, not
 * here.
 *
 * `embedded` folds the list into a disclosure for use inside an existing
 * card (fleet, roster, settings). Money detail pages keep the default card.
 */
export async function ChangeHistory({
  events,
  canRevert,
  embedded = false,
  title,
}: {
  events: readonly HistoryEvent[];
  /** Whether the reader may restore: a manager's pages only. Never assumed. */
  canRevert: boolean;
  /** Fold into a disclosure when nested inside another card. */
  embedded?: boolean;
  /** What the fold or the card is called; the catalogue's own title by default. */
  title?: ReactNode;
}) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  // Only a trail with a restore that asks for the password reads the session
  // for it; the read is memoised for the request.
  const reader =
    canRevert && events.some((event) => isRevertible(event) && asksForPasswordToRevert(event))
      ? await readCurrentUser()
      : null;
  const reauthConfirmed = isRecentlyReauthenticated(reader?.reauthenticatedAt ?? null);
  const body = historyList(events, canRevert, reauthConfirmed, t, format);
  const heading = title ?? t("history.title");

  if (embedded) {
    return (
      <LazyDisclosure summary={heading} icon="calendar" tone="quiet" testId="change-history">
        <Inset>{body}</Inset>
      </LazyDisclosure>
    );
  }

  return (
    <Card data-testid="change-history">
      <CardHeader title={heading} />
      <CardBody className="flex flex-col gap-4">{body}</CardBody>
    </Card>
  );
}

function historyList(
  events: readonly HistoryEvent[],
  canRevert: boolean,
  reauthConfirmed: boolean,
  t: Translator,
  format: Formatter,
): ReactNode {
  if (events.length === 0) return <EmptyState compact title={t("history.empty")} />;

  return (
    <ol className="flex flex-col gap-4">
      {[...events].reverse().map((event) => {
        const before = asSnapshot(event.before);
        const after = asSnapshot(event.after);
        const systemReason = systemReasonOf(event.reason);
        return (
          <li
            key={event.id}
            className="border-line flex flex-col gap-2 border-b pb-4 last:border-0 last:pb-0"
            data-testid="history-event"
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <time dateTime={event.occurredAt.toISOString()} className="text-ink font-medium">
                {format.dateTime(event.occurredAt, "instantShortWithTime")}
              </time>
              <span className="text-ink-muted">
                {t("history.by", {
                  name: event.actor ? accountName(event.actor.name, t) : t("history.system"),
                })}
              </span>
              <span className="text-ink">{enumLabel(t, "auditAction", event.action)}</span>
            </div>
            {systemReason ? (
              <p className="text-ink-muted text-sm">{t(SYSTEM_REASONS[systemReason])}</p>
            ) : event.reason ? (
              <p className="text-ink-muted text-sm">
                {t("history.reason", { reason: event.reason })}
              </p>
            ) : null}
            {diff(event.entityType, before, after, t, format)}
            {canRevert && isRevertible(event) ? (
              <RevertForm
                eventId={event.id}
                asksForPassword={asksForPasswordToRevert(event)}
                reauthConfirmed={reauthConfirmed}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function diff(
  entity: AuditEntityType,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  t: Translator,
  format: Formatter,
): ReactNode {
  const fields = changedFields(before, after);
  if (fields.length === 0) return null;

  return (
    <dl className="grid gap-2 text-sm">
      {fields.map((field) => (
        <div key={field} className="grid gap-1 sm:grid-cols-[8rem_1fr] sm:gap-2">
          <dt className="text-ink-faint">{fieldLabel(field, t)}</dt>
          <dd className="text-ink flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-ink-muted line-through">
              <span className="sr-only">{t("common.labelled", { label: t("history.from") })} </span>
              {diffValue(entity, field, before?.[field] ?? null, t, format)}
            </span>
            <span aria-hidden className="text-ink-faint">
              {t("history.becomes")}
            </span>
            <span>
              <span className="sr-only">{t("common.labelled", { label: t("history.to") })} </span>
              {diffValue(entity, field, after?.[field] ?? null, t, format)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Whether the catalogue names a field. A snapshot holds whatever columns the
 * record had, and a column the catalogue does not name is shown as stored.
 * The French catalogue's keys are every catalogue's (`catalogs.test.ts`).
 */
function isLabelledField(field: string): field is NamespaceKey<"field"> {
  return Object.hasOwn(fr.field, field);
}

function fieldLabel(field: string, t: Translator): string {
  return isLabelledField(field) ? t(`field.${field}`) : field;
}

function diffValue(
  entity: AuditEntityType,
  field: string,
  value: unknown,
  t: Translator,
  format: Formatter,
): ReactNode {
  if (value == null || value === "") {
    return <span className="text-ink-faint">{t("common.none")}</span>;
  }
  if (typeof value === "boolean") return value ? t("common.yes") : t("common.no");
  const kind = auditFieldKind(field);
  if (typeof value === "number" && kind === "money") {
    return <Money amount={value} />;
  }
  if (typeof value === "number" && kind === "time") return timeOfDayText(value);
  if (kind === "rate" && (typeof value === "string" || typeof value === "number")) {
    return rateText(Number(value));
  }
  const day = snapshotDay(value);
  if (day) return formatDay(format, day, "dayLong");
  const vocabulary = enumFieldOf(entity, field);
  // A list of words of one vocabulary: the papers every motorcycle carries.
  if (Array.isArray(value) && vocabulary) {
    if (value.length === 0) return <span className="text-ink-faint">{t("common.none")}</span>;
    return format.list(
      value.map((word) =>
        typeof word === "string" ? (enumValueLabel(vocabulary, word, t) ?? word) : String(word),
      ),
      { type: "conjunction" },
    );
  }
  if (typeof value === "object") return JSON.stringify(value);
  if (vocabulary && typeof value === "string") {
    const label = enumValueLabel(vocabulary, value, t);
    if (label !== null) return label;
  }
  return String(value);
}

/**
 * A stored code in the words the screens use for it: "Au garage", not
 * `IN_REPAIR`. Null for a value the vocabulary no longer holds, which is then
 * shown as stored rather than as a missing message.
 */
function enumValueLabel(vocabulary: EnumField, value: string, t: Translator): string | null {
  switch (vocabulary) {
    case "account":
      return isMemberOf(Account, value) ? enumLabel(t, "account", value) : null;
    case "dayKind":
      return isMemberOf(DayKind, value) ? enumLabel(t, "dayKind", value) : null;
    case "debtType":
      return isMemberOf(DebtType, value) ? enumLabel(t, "debtType", value) : null;
    case "driverStatus":
      return isMemberOf(DriverStatus, value) ? enumLabel(t, "driverStatus", value) : null;
    case "expenseCategory":
      return isMemberOf(ExpenseCategory, value) ? enumLabel(t, "expenseCategory", value) : null;
    case "ledgerKind":
      return isMemberOf(LedgerEntryKind, value) ? enumLabel(t, "ledgerKind", value) : null;
    case "locale":
      return isSupportedLocale(value) ? LOCALE_LABELS[value] : null;
    case "logEntryKind":
      return isMemberOf(LogEntryKind, value) ? enumLabel(t, "logEntryKind", value) : null;
    case "motorcycleStatus":
      return isMemberOf(MotorcycleStatus, value) ? enumLabel(t, "motorcycleStatus", value) : null;
    case "paperKind":
      return isMemberOf(PaperKind, value) ? enumLabel(t, "paperKind", value) : null;
    case "driverPaperKind":
      return isMemberOf(DriverPaperKind, value) ? enumLabel(t, "driverPaperKind", value) : null;
    case "revenueType":
      return isMemberOf(RevenueType, value) ? enumLabel(t, "revenueType", value) : null;
    case "role":
      return isMemberOf(Role, value) ? enumLabel(t, "role", value) : null;
    case "shortfallReason":
      return isMemberOf(ShortfallReason, value) ? enumLabel(t, "shortfallReason", value) : null;
    case "standDownReason":
      return isMemberOf(StandDownReason, value) ? enumLabel(t, "standDownReason", value) : null;
    case "taskRecurrence":
      return isMemberOf(TaskRecurrence, value) ? enumLabel(t, "taskRecurrence", value) : null;
    case "taskStatus":
      return isMemberOf(TaskStatus, value) ? enumLabel(t, "taskStatus", value) : null;
  }
}

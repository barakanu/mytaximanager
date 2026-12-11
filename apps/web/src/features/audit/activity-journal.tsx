import { Fragment } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { AuditAction, businessDayOf } from "@mtm/domain";
import type { ActivityEvent } from "@mtm/services";
import { deviceName } from "@/lib/device-name";
import { EntityLink } from "@/components/ui/entity-link";
import { EmptyState } from "@/components/ui/page";
import { RecordDay, RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { activityHref } from "@/features/audit/activity-href";
import { type Translate, actTitle, refusalLabel } from "@/features/audit/activity-title";
import { enumLabel } from "@mtm/platform/i18n";
import { formatDay } from "@/lib/day";
import { accountName } from "@/lib/names";
import { groupByDay } from "@/lib/journal";

/** The address and the device, named as the sessions list names a device. */
function cameFrom(
  event: { readonly ipAddress: string | null; readonly userAgent: string | null },
  t: Translate,
): string {
  return joinParts(t("common.separator"), [
    event.ipAddress ? t("history.fromAddress", { address: event.ipAddress }) : null,
    event.userAgent ? deviceName(t, event.userAgent) : null,
  ]);
}

const REFUSALS: ReadonlySet<AuditAction> = new Set([
  AuditAction.SIGN_IN_FAILED,
  AuditAction.UNLOCK_FAILED,
]);

/**
 * Who the row names. A refusal was nobody's: whoever typed the secret proved
 * nothing — and not the system's either, which is what an act with no actor
 * usually says.
 */
function actedBy(event: ActivityEvent, t: Translate): string | null {
  if (event.actor) return t("history.by", { name: accountName(event.actor.name, t) });
  if (event.kind === "audit" && REFUSALS.has(event.action)) return null;
  return t("history.by", { name: t("history.system") });
}

/** The account an act was for, when it is not its actor's: "for Ada". */
function actedFor(event: ActivityEvent, t: Translate): string | null {
  if (event.kind !== "audit" || event.account === null) return null;
  return t("history.forAccount", { name: accountName(event.account.name, t) });
}

/**
 * Acts ruled by the fleet's day, newest first, each a way into the fiche.
 *
 * A row's first line is what was done and to what, as a line of the cash
 * book is its kind and its subject; the second is who and when, on a
 * connection and on an act alike. A refusal adds why the door stayed shut.
 * A connection wears no badge: "Connexion" is the word for it, and the acts
 * on an account that the same filter lists never wore one.
 */
export async function ActivityJournal({
  events,
  viewerId,
  timeZone,
  empty,
}: {
  events: readonly ActivityEvent[];
  viewerId: string;
  timeZone: string;
  empty: string;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const translate: Translate = (key, values) => t(key, values);
  const labelEnum = (namespace: "auditAction", value: AuditAction) =>
    enumLabel(translate, namespace, value);

  if (events.length === 0) {
    return <EmptyState compact title={empty} />;
  }

  const days = groupByDay(events, (event) => businessDayOf(event.occurredAt, timeZone));

  return (
    <RecordList label={t("settings.activity")} testId="activity-journal">
      {days.map((day) => (
        <Fragment key={day.day}>
          <RecordDay
            label={
              <EntityLink entity={{ kind: "day", day: day.day }} tone="quiet">
                {formatDay(format, day.day, "dayShortWeekday")}
              </EntityLink>
            }
          />
          {day.rows.map((event) => {
            const when = format.dateTime(event.occurredAt, "instantTime");
            const role = event.actorRole !== null ? enumLabel(t, "role", event.actorRole) : null;
            const refusal =
              event.kind === "audit" ? refusalLabel(event.refusalResult, translate) : null;
            const meta = joinParts(t("common.separator"), [
              actedBy(event, translate),
              actedFor(event, translate),
              role,
              when,
              refusal,
              cameFrom(event, translate),
            ]);
            if (event.kind === "connection") {
              return (
                <RecordRow
                  key={event.id}
                  href={activityHref(event, viewerId) ?? undefined}
                  testId="activity-event"
                  title={t(
                    event.connectionKind === "UNLOCK"
                      ? "settings.connectionUnlock"
                      : "settings.connectionSignIn",
                  )}
                  meta={meta}
                />
              );
            }
            return (
              <RecordRow
                key={event.id}
                href={activityHref(event, viewerId) ?? undefined}
                testId="activity-event"
                title={actTitle(event, translate, labelEnum)}
                meta={meta}
              />
            );
          })}
        </Fragment>
      ))}
    </RecordList>
  );
}

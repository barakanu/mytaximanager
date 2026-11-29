import { Fragment, type ReactElement, type ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { type PaperAlert } from "@mtm/services";
import { ButtonLink } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
import { papersHref } from "@/lib/routes";
import { ImmobiliseForPapers } from "@/features/fleet/stand-downs/immobilise-for-papers";

/**
 * Split alerts into the three banners: critical kind missing/expired, other
 * expired, and anything expiring. Shared by motorcycle and driver panels.
 */
export function partitionPaperAlerts<T extends { kind: string; status: string }>(
  alerts: readonly T[],
  criticalKind: string,
): { critical: T[]; expired: T[]; expiring: T[]; lineCount: number } {
  const critical = alerts.filter(
    (alert) => alert.kind === criticalKind && alert.status !== "EXPIRING",
  );
  const expired = alerts.filter(
    (alert) => alert.kind !== criticalKind && alert.status === "EXPIRED",
  );
  const expiring = alerts.filter((alert) => alert.status === "EXPIRING");
  const lineCount =
    (critical.length > 0 ? 1 : 0) + (expired.length > 0 ? 1 : 0) + (expiring.length > 0 ? 1 : 0);
  return { critical, expired, expiring, lineCount };
}

/**
 * The one sentence a folded banner says, and whether it is critical.
 *
 * One kind of alert: the summary is its sentence. Several: the summary counts
 * them, and each list below is headed by its own sentence.
 */
export async function motorcycleAlertHeadline(
  alerts: readonly PaperAlert[],
): Promise<{ text: string; critical: boolean }> {
  const t = await getTranslations("paper");
  const {
    critical: uninsured,
    expired,
    expiring,
    lineCount,
  } = partitionPaperAlerts(alerts, "INSURANCE");
  const headline =
    uninsured.length > 0
      ? t("alertTitle", { count: uninsured.length })
      : expired.length > 0
        ? t("alertExpired", { count: expired.length })
        : t("alertExpiring", { count: expiring.length });
  return {
    text: lineCount > 1 ? t("alertSummary", { count: lineCount }) : headline,
    critical: uninsured.length > 0 || expired.length > 0,
  };
}

/** The motorcycles an alert names, grouped by what is wrong with their papers. */
export async function MotorcycleAlertPanels({
  alerts,
  today,
  canWrite,
}: {
  alerts: readonly PaperAlert[];
  today: BusinessDay;
  canWrite: boolean;
}) {
  const t = await getTranslations("paper");
  const {
    critical: uninsured,
    expired,
    expiring,
    lineCount,
  } = partitionPaperAlerts(alerts, "INSURANCE");
  const several = lineCount > 1;

  return (
    <div className="flex flex-col gap-3">
      {uninsured.length > 0 ? (
        <PaperAlertGroup heading={several ? t("alertTitle", { count: uninsured.length }) : null}>
          {canWrite ? (
            <UninsuredAnswers alerts={uninsured} today={today} />
          ) : (
            <MotorcycleLinks alerts={uninsured} />
          )}
        </PaperAlertGroup>
      ) : null}
      {expired.length > 0 ? (
        <PaperAlertGroup heading={several ? t("alertExpired", { count: expired.length }) : null}>
          <MotorcycleLinks alerts={expired} />
        </PaperAlertGroup>
      ) : null}
      {expiring.length > 0 ? (
        <PaperAlertGroup heading={several ? t("alertExpiring", { count: expiring.length }) : null}>
          <MotorcycleLinks alerts={expiring} />
        </PaperAlertGroup>
      ) : null}
    </div>
  );
}

/** One kind of alert: its sentence, when the summary has not said it, and its subjects. */
export function PaperAlertGroup({
  heading,
  children,
}: {
  heading: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      {heading ? <p className="font-medium">{heading}</p> : null}
      {children}
    </div>
  );
}

/**
 * The names an alert is about, once each, as links joined the way the locale
 * joins a list — "1, 2 et 3" — by the formatter, not by a comma typed here.
 */
export async function PaperAlertLinks({ links }: { links: readonly (string | ReactElement)[] }) {
  const format = await getFormatter();
  const parts: readonly ReactNode[] = [...format.list(links, { type: "conjunction" })];
  return (
    <p>
      {parts.map((part, index) => {
        if (typeof part === "string") return null;
        const following = parts[index + 1];
        return (
          <Fragment key={index}>
            <span className="inline-block whitespace-nowrap">
              {part}
              {typeof following === "string" ? following.trimEnd() : null}
            </span>{" "}
          </Fragment>
        );
      })}
    </p>
  );
}

/** Each motorcycle an alert names, once, in the fleet's order. */
function motorcyclesOf(alerts: readonly PaperAlert[]): PaperAlert[] {
  return [...new Map(alerts.map((alert) => [alert.motorcycleId, alert])).values()];
}

/**
 * The one-tap answer to each motorcycle riding uninsured. Insurance that ran
 * out: off the road for its papers, from today;
 * nothing is blocked, and once declared the motorcycle leaves the alert.
 * Insurance never recorded — every motorcycle of a fleet that has just opened
 * its books — is answered by recording it: offered "immobilise" there, a new
 * fleet was asked to take its whole fleet off the road for a date nobody had
 * typed yet.
 *
 * One row per motorcycle: its name, which leads to its papers, and the answer
 * opposite it. The names used to be written twice — in a sentence of links,
 * then again beside each button — and the banner stood taller than the fleet
 * it was about.
 */
async function UninsuredAnswers({
  alerts,
  today,
}: {
  alerts: readonly PaperAlert[];
  today: BusinessDay;
}) {
  const t = await getTranslations();
  return (
    <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
      {motorcyclesOf(alerts).map((alert) => (
        <li key={alert.motorcycleId} className="flex items-center justify-between gap-3">
          <TextLink href={papersHref(alert.motorcycleId)} data-testid="paper-alert-link">
            {t("motorcycle.label", { number: alert.number })}
          </TextLink>
          {alert.status === "UNKNOWN" ? (
            <ButtonLink
              href={papersHref(alert.motorcycleId)}
              variant="secondary"
              size="sm"
              icon="plus"
              data-testid={`alert-record-insurance-${alert.number}`}
            >
              {t("paper.recordInsurance")}
            </ButtonLink>
          ) : (
            <ImmobiliseForPapers
              motorcycleId={alert.motorcycleId}
              day={today}
              testId={`alert-immobilise-${alert.number}`}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The motorcycles an alert is about, once each, as links.
 *
 * The links are joined the way the locale joins a list — "1, 2 et 3" — by the
 * formatter, not by a comma typed here: the comma and the last conjunction are
 * as much a matter of language as the words around them. Each link keeps what
 * follows it on its own line: under a finger a link is a box 44 pixels tall,
 * and a line was free to break between that box and its comma, which then
 * opened the next line.
 */
async function MotorcycleLinks({ alerts }: { alerts: readonly PaperAlert[] }) {
  const t = await getTranslations();
  return (
    <PaperAlertLinks
      links={motorcyclesOf(alerts).map((alert) => (
        <TextLink
          key={alert.motorcycleId}
          href={papersHref(alert.motorcycleId)}
          data-testid="paper-alert-link"
        >
          {t("motorcycle.label", { number: alert.number })}
        </TextLink>
      ))}
    />
  );
}

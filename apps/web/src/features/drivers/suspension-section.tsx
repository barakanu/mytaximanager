import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { DriverRecord, SuspensionRecord } from "@mtm/services";
import { Joined } from "@/components/domain/row-parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { voidSuspensionEntry } from "@/app/actions/declarations";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { VoidPeriodForm } from "@/features/ledger/record/void-form";
import { formatDay } from "@/lib/day";
import { PERIOD_TONE } from "@/lib/status-tone";
import {
  CorrectSuspensionForm,
  DeclareSuspensionForm,
  LiftSuspensionForm,
} from "./suspension-forms";

/**
 * A driver's suspensions, on their page: whether
 * they are on duty today, the form that suspends them or lifts it, and every
 * period they were kept off duty, each with its correction, void and trail.
 *
 * Suspended, their motorcycle has nobody on duty: its days count as a loss
 * without anyone typing it, and takings recorded then are attributed to
 * nobody. The form says so before it is saved.
 *
 * The manager's, on a record still open; a partner reads it, and a record
 * with nothing to show draws nothing for them.
 */
export async function SuspensionSection({
  driver,
  today,
  editable,
}: {
  driver: DriverRecord;
  today: BusinessDay;
  /** The manager, on a record that is not anonymised. */
  editable: boolean;
}) {
  if (!editable && driver.suspensions.length === 0) return null;
  const t = await getTranslations();
  const format = await getFormatter();
  const current = driver.suspension;
  const gone = driver.leftOn !== null && driver.leftOn <= today;

  return (
    <Card data-testid="suspensions">
      <CardHeader title={t("suspension.many")} help={t("suspension.help")} />
      <CardBody className="flex flex-col gap-4">
        {current ? (
          <p
            className="text-ink flex flex-wrap items-center gap-2 text-sm"
            data-testid="suspension-current"
          >
            <Badge tone={PERIOD_TONE}>{t("suspension.badge")}</Badge>
            {spanOf(t, format, current)}
          </p>
        ) : (
          <p className="text-ink-muted text-sm" data-testid="suspension-none">
            {t("suspension.onDuty")}
          </p>
        )}

        {editable && current ? (
          <LazyDisclosure
            tone="quiet"
            icon="check"
            summary={t("suspension.lift")}
            testId="lift-suspension-disclosure"
          >
            <LiftSuspensionForm suspension={current} today={today} />
          </LazyDisclosure>
        ) : null}
        {editable && !current && !gone ? (
          <LazyDisclosure
            tone="quiet"
            icon="close"
            summary={t("suspension.declare")}
            testId="declare-suspension-disclosure"
          >
            <DeclareSuspensionForm driverId={driver.id} today={today} />
          </LazyDisclosure>
        ) : null}

        {driver.suspensions.length > 0 ? (
          <ul className="border-line flex flex-col border-t" aria-label={t("suspension.history")}>
            {driver.suspensions.map((suspension) => (
              <li
                key={suspension.id}
                className="border-line flex flex-col gap-1 border-b py-3 text-sm last:border-b-0"
                data-testid="suspension-row"
              >
                <span
                  className={
                    suspension.voidedAt ? "text-ink-faint line-through" : "text-ink font-medium"
                  }
                >
                  {spanOf(t, format, suspension)}
                </span>
                {suspension.notes ? <p className="text-ink-muted">{suspension.notes}</p> : null}
                {suspension.voidedAt ? (
                  <p className="text-ink-faint text-xs">
                    <Joined
                      parts={[
                        t("correction.voided"),
                        suspension.voidReason
                          ? t("correction.voidedBecause", { reason: suspension.voidReason })
                          : null,
                      ]}
                    />
                  </p>
                ) : null}
                {editable ? (
                  <LazyDisclosure tone="quiet" icon="edit" summary={t("suspension.correct")}>
                    <div className="flex flex-col gap-3">
                      {suspension.voidedAt ? null : (
                        <>
                          <CorrectSuspensionForm suspension={suspension} today={today} />
                          <VoidPeriodForm
                            id={suspension.id}
                            action={voidSuspensionEntry}
                            kind="suspension"
                          />
                        </>
                      )}
                      <EntityChangeHistory
                        entityType="DriverSuspension"
                        entityId={suspension.id}
                        canRevert
                      />
                    </div>
                  </LazyDisclosure>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardBody>
    </Card>
  );
}

/** A suspension's days, in words: running since a day, or from one day to another. */
function spanOf(
  t: Awaited<ReturnType<typeof getTranslations<never>>>,
  format: Awaited<ReturnType<typeof getFormatter>>,
  suspension: SuspensionRecord,
): string {
  return suspension.endsOn
    ? t("suspension.period", {
        from: formatDay(format, suspension.startsOn),
        to: formatDay(format, suspension.endsOn),
      })
    : t("suspension.since", { date: formatDay(format, suspension.startsOn) });
}

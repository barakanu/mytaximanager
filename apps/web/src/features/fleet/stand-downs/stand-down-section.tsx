import { getFormatter, getTranslations } from "next-intl/server";
import { type BusinessDay, addDays } from "@mtm/domain";
import { type MotorcycleRecord, type StandDownRecord, systemReasonOf } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { TextLink } from "@/components/ui/text-link";
import { voidStandDownEntry } from "@/app/actions/declarations";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { VoidPeriodForm } from "@/features/ledger/record/void-form";
import { formatDay } from "@/lib/day";
import { repairExpenseHref, taskHref } from "@/lib/routes";
import { PERIOD_TONE } from "@/lib/status-tone";
import { CorrectStandDownForm } from "./correct-stand-down-form";
import { DeclareStandDownForm } from "./declare-stand-down-form";
import { ReturnToServiceForm } from "./return-to-service-form";

/**
 * How long after a motorcycle is back its repair bill is still asked for: the
 * garage's invoice often follows the motorcycle by a few days.
 */
const REPAIR_BILL_DAYS = 30;

/**
 * A motorcycle's immobilisations, on its page:
 * whether it is on the road today, the one form that changes that — take it
 * off the road, or put it back — and every period it was declared in, each
 * with its task, what it cost, and its correction, void and trail.
 *
 * Back on the road after a repair with nothing yet paid for it, the section
 * offers the expense, opened on that immobilisation: the declaration's last
 * consequence, proposed and never recorded by itself.
 *
 * A partner reads all of it and changes nothing; a sold motorcycle takes no
 * new period.
 */
export async function StandDownSection({
  motorcycle,
  today,
  canManage,
}: {
  motorcycle: MotorcycleRecord;
  today: BusinessDay;
  canManage: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const current = motorcycle.standDown;
  const gone = motorcycle.leftServiceOn !== null && motorcycle.leftServiceOn <= today;
  const unpaid = canManage && !current ? unpaidRepair(motorcycle.standDowns, today) : null;

  return (
    <Card id="immobilisation" className="scroll-mt-20" data-testid="stand-downs">
      <CardHeader title={t("standDown.many")} help={t("standDown.help")} />
      <CardBody className="flex flex-col gap-4">
        {current ? (
          <div className="flex flex-col gap-1 text-sm" data-testid="stand-down-current">
            <p className="text-ink flex flex-wrap items-center gap-2">
              <Badge tone={PERIOD_TONE}>{t("standDown.badge")}</Badge>
              <Joined
                parts={[
                  t("standDown.runningSince", { date: formatDay(format, current.startsOn) }),
                  enumLabel(t, "standDownReason", current.reason),
                ]}
              />
            </p>
            {current.notes ? <p className="text-ink-muted">{current.notes}</p> : null}
            {current.task ? (
              <TextLink href={taskHref(current.task.id)} className="w-fit">
                {t("standDown.task", { title: current.task.title })}
              </TextLink>
            ) : null}
          </div>
        ) : (
          <p className="text-ink-muted text-sm" data-testid="stand-down-none">
            {t("standDown.onTheRoad")}
          </p>
        )}

        {canManage && current ? (
          <LazyDisclosure
            tone="quiet"
            icon="check"
            summary={t("standDown.returnToService")}
            testId="return-to-service-disclosure"
          >
            <ReturnToServiceForm
              standDownId={current.id}
              since={current.startsOn}
              today={today}
              task={current.task && !current.task.done ? { title: current.task.title } : null}
            />
          </LazyDisclosure>
        ) : null}

        {canManage && !current && !gone ? (
          <LazyDisclosure
            tone="quiet"
            icon="close"
            summary={t("standDown.declare")}
            testId="declare-stand-down-disclosure"
          >
            <DeclareStandDownForm
              motorcycle={{ id: motorcycle.id, number: motorcycle.number }}
              today={today}
            />
          </LazyDisclosure>
        ) : null}

        {unpaid ? (
          <ButtonLink
            href={repairExpenseHref(motorcycle.id, unpaid.id)}
            icon="plus"
            className="w-fit"
            data-testid="record-repair-expense"
          >
            {t("standDown.recordRepair")}
          </ButtonLink>
        ) : null}

        {motorcycle.standDowns.length > 0 ? (
          <ul className="border-line flex flex-col border-t" aria-label={t("standDown.history")}>
            {motorcycle.standDowns.map((standDown) => (
              <StandDownRow
                key={standDown.id}
                standDown={standDown}
                today={today}
                canManage={canManage}
              />
            ))}
          </ul>
        ) : null}
      </CardBody>
    </Card>
  );
}

/**
 * The immobilisation just behind a motorcycle back on the road, when it was a
 * repair nobody has paid for yet: ended within the last days, live, and no
 * expense naming it.
 */
function unpaidRepair(
  standDowns: readonly StandDownRecord[],
  today: BusinessDay,
): StandDownRecord | null {
  const last = standDowns.find((standDown) => standDown.voidedAt === null);
  if (!last?.endsOn || last.spent > 0 || last.reason === "PAPERS") return null;
  return last.endsOn >= addDays(today, -REPAIR_BILL_DAYS) ? last : null;
}

/**
 * Why a period was voided: the manager's words, or the application's when a
 * return to service found it never began.
 */
function voidedBecause(
  t: Awaited<ReturnType<typeof getTranslations<never>>>,
  reason: string | null,
): string | null {
  if (reason === null) return null;
  return systemReasonOf(reason) === "rodeOnItsFirstDay"
    ? t("history.systemReason.rodeOnItsFirstDay")
    : t("correction.voidedBecause", { reason });
}

/** One period: its days and reason, its task, what it cost, and — for the manager — its changes. */
async function StandDownRow({
  standDown,
  today,
  canManage,
}: {
  standDown: StandDownRecord;
  today: BusinessDay;
  canManage: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const voided = standDown.voidedAt !== null;
  const days = standDown.endsOn
    ? t("standDown.period", {
        from: formatDay(format, standDown.startsOn),
        to: formatDay(format, standDown.endsOn),
      })
    : t("standDown.runningSince", { date: formatDay(format, standDown.startsOn) });

  return (
    <li
      className="border-line flex flex-col gap-1 border-b py-3 text-sm last:border-b-0"
      data-testid="stand-down-row"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className={voided ? "text-ink-faint line-through" : "text-ink font-medium"}>
          <Joined parts={[enumLabel(t, "standDownReason", standDown.reason), days]} />
        </span>
        {standDown.spent > 0 ? (
          <span className="text-ink-muted tabular-nums" data-testid="stand-down-spent">
            {t("common.labelled", { label: t("standDown.spent") })}{" "}
            <Money amount={standDown.spent} />
          </span>
        ) : null}
      </div>
      {standDown.notes ? <p className="text-ink-muted">{standDown.notes}</p> : null}
      {standDown.task ? (
        <TextLink href={taskHref(standDown.task.id)} className="w-fit text-xs">
          {t("standDown.task", { title: standDown.task.title })}
        </TextLink>
      ) : null}
      {voided ? (
        <p className="text-ink-faint text-xs">
          <Joined parts={[t("correction.voided"), voidedBecause(t, standDown.voidReason)]} />
        </p>
      ) : null}
      {canManage ? (
        <LazyDisclosure tone="quiet" icon="edit" summary={t("standDown.correct")}>
          <div className="flex flex-col gap-3">
            {voided ? null : (
              <>
                <CorrectStandDownForm
                  standDown={{
                    id: standDown.id,
                    startsOn: standDown.startsOn,
                    endsOn: standDown.endsOn,
                    reason: standDown.reason,
                    notes: standDown.notes,
                  }}
                  today={today}
                />
                <VoidPeriodForm id={standDown.id} action={voidStandDownEntry} kind="standDown" />
              </>
            )}
            <EntityChangeHistory
              entityType="MotorcycleStandDown"
              entityId={standDown.id}
              canRevert={canManage}
            />
          </div>
        </LazyDisclosure>
      ) : null}
    </li>
  );
}

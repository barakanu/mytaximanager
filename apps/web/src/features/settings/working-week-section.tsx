import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay, WeekKinds } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { type WorkingWeekRecord, weekInForce, workingWeeks } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { formatDay } from "@/lib/day";
import { WEEKDAYS } from "./weekdays";
import { WorkingWeekForm } from "./working-week-form";

/**
 * Settings → Exploitation: the fleet's week. The week in force today, the form that changes it from a day, and every
 * week the fleet has had, each with its trail and a revert — what the day's
 * screen, the reminder and every report read to know whether a day was owed.
 * The compiled `OPERATION.workingDays` only seeds a new database's first one.
 */
export async function WorkingWeekSection({
  today,
  suggestedReason,
  fromSetup = false,
}: {
  today: BusinessDay;
  suggestedReason?: string | undefined;
  fromSetup?: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const [inForce, weeks] = await Promise.all([weekInForce(today), workingWeeks()]);

  return (
    <Card data-testid="working-week-card">
      <CardHeader title={t("workingWeek.one")} help={t("workingWeek.help")} />
      <CardBody className="flex flex-col gap-5 pt-3">
        <WeekLine
          week={inForce}
          heading={t("workingWeek.inForce", { date: formatDay(format, inForce.startsOn) })}
          testId="working-week-in-force"
        />
        <WorkingWeekForm
          today={today}
          kinds={inForce.kinds}
          suggestedReason={suggestedReason}
          fromSetup={fromSetup}
        />
        <LazyDisclosure tone="quiet" icon="calendar" summary={t("workingWeek.history")}>
          <ul className="flex flex-col gap-4">
            {weeks.map((week) => (
              <li key={week.id} className="flex flex-col gap-2">
                <WeekLine
                  week={week}
                  heading={
                    week.startsOn > today
                      ? t("workingWeek.planned", { date: formatDay(format, week.startsOn) })
                      : t("workingWeek.since", { date: formatDay(format, week.startsOn) })
                  }
                />
                <EntityChangeHistory entityType="WorkingWeek" entityId={week.id} canRevert />
              </li>
            ))}
          </ul>
        </LazyDisclosure>
      </CardBody>
    </Card>
  );
}

/** A week in one line per weekday, Monday first: what each day is. */
async function WeekLine({
  week,
  heading,
  testId,
}: {
  week: Pick<WorkingWeekRecord, "kinds">;
  heading: string;
  testId?: string;
}) {
  const t = await getTranslations();
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid={testId}>
      <p className="text-ink-muted">{heading}</p>
      {/* One day to a line on a phone, as the comment above says: two days
          across left "Mercredi" 140 pixels to share with "Recette due", and
          the kind broke under its own first word. */}
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
        {WEEKDAYS.map(({ field, index }) => (
          <div key={field} className="flex justify-between gap-2">
            <dt className="text-ink-faint">{t(`field.${field}`)}</dt>
            <dd className="text-ink text-right whitespace-nowrap">
              {enumLabel(t, "dayKind", kindOf(week.kinds, index))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function kindOf(kinds: WeekKinds, index: number) {
  return kinds[index as 0 | 1 | 2 | 3 | 4 | 5 | 6];
}

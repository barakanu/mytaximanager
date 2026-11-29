import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { type BusinessDay, addDays, startOfWeek } from "@mtm/domain";
import { ButtonLink } from "@/components/ui/button";
import { StepLinks } from "@/components/ui/step-links";
import { weekHref } from "@/lib/routes";

/**
 * The way to the week before while the activity had begun, to the week after
 * while it has begun, and back to the week under way from any other.
 */
export async function WeekControls({
  from,
  today,
  start,
  period,
}: {
  from: BusinessDay;
  today: BusinessDay;
  /** The activity's first day: the week holding it is the first one. */
  start: BusinessDay;
  /** The week's working days, in words: what the arrows step through. */
  period: ReactNode;
}) {
  const t = await getTranslations();
  const next = addDays(from, 7);
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <StepLinks
        period={<span data-testid="week-period">{period}</span>}
        previous={{
          href: from > startOfWeek(start) ? weekHref(addDays(from, -7)) : undefined,
          label: t("week.previousWeek"),
          testId: "week-previous",
        }}
        next={{
          href: next <= today ? weekHref(next) : undefined,
          label: t("week.nextWeek"),
          testId: "week-next",
        }}
      />
      {from !== startOfWeek(today) ? (
        <ButtonLink href="/week" variant="ghost" data-testid="week-current">
          {t("common.thisWeek")}
        </ButtonLink>
      ) : null}
    </div>
  );
}

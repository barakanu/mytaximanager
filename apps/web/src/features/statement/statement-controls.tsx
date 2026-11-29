import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { type BusinessDay, addDays, endOfMonth, startOfMonth } from "@mtm/domain";
import { ButtonLink } from "@/components/ui/button";
import { StepLinks } from "@/components/ui/step-links";
import { monthHref } from "@/lib/routes";

/**
 * The way to the month before while the activity had begun, to the month
 * after once it has begun, and back to the month under way from any other.
 */
export async function StatementControls({
  month,
  today,
  start,
  period,
}: {
  month: BusinessDay;
  today: BusinessDay;
  /** The activity's first day: its month is the first statement. */
  start: BusinessDay;
  /** The month, in words: what the arrows step through. */
  period: ReactNode;
}) {
  const t = await getTranslations();
  const current = startOfMonth(today);
  const next = addDays(endOfMonth(month), 1);
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <StepLinks
        period={period}
        previous={{
          href: month > startOfMonth(start) ? monthHref(addDays(month, -1)) : undefined,
          label: t("statement.previousMonth"),
          testId: "statement-previous",
        }}
        next={{
          href: next <= current ? monthHref(next) : undefined,
          label: t("statement.nextMonth"),
          testId: "statement-next",
        }}
      />
      {month !== current ? (
        <ButtonLink href="/statement" variant="ghost" data-testid="statement-current">
          {t("common.thisMonth")}
        </ButtonLink>
      ) : null}
    </div>
  );
}

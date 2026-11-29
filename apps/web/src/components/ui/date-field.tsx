import type { ComponentProps } from "react";
import { useLocale } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { Input } from "@/components/ui/field";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * The one date control in the application.
 *
 * The value is always an ISO calendar day (`YYYY-MM-DD`). The browser's own
 * picker follows the OS for its chrome, but `lang` is set from the UI locale
 * so a French session is not shown US order where the engine honours the
 * attribute — and with thirty-seven raw `type="date"` inputs it was, on every
 * form but one.
 *
 * `today` is the fleet's today, and the ceiling: nothing is recorded ahead of
 * the fleet's own calendar, whatever the device's clock says, and a form that
 * spelt its own `max` was a form that could forget it. A `plan` — a debt's due
 * date, a paper's expiry, a task's deadline — is the one kind of date that is
 * allowed to lie ahead, and says so. `min` is for what cannot precede
 * something else: a repayment before the debt, an expiry before the issue.
 *
 * The activity's first day is the floor, the same way: nothing is dated
 * before the business began, and a calendar that offered 2020 to a fleet
 * founded in 2025 invited a typo nobody would see. It is read from the
 * fleet's terms (`useFleetTerms`), so no form spells it either; a later
 * `min` wins over it. A plan has no floor, and neither has a date that is
 * not a day of the books (`beforeActivity`): a paper may have been issued
 * before the fleet bought the motorcycle, and a motorcycle bought, a driver
 * joining or taking it are the fleet's history, which precedes its books.
 *
 * Lint refuses `type="date"` anywhere else (`mtm/no-raw-date-input`).
 *
 * No `"use client"`: `useLocale` works in a Server Component, so the day
 * navigator's and the period picker's plain GET forms use it too.
 */
export function DateField({
  today,
  plan = false,
  beforeActivity = false,
  min,
  max,
  lang,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "min" | "max"> & {
  /** The fleet's today, from `currentBusinessDay()`: the latest day allowed unless `plan`. */
  today: BusinessDay;
  /** A date that may lie ahead: a due date, an expiry, a deadline. */
  plan?: boolean;
  /** A date that may lie before the activity's first day: a paper's issue, the fleet's history. */
  beforeActivity?: boolean;
  /** The earliest day allowed, when something else came first. Empty means none. */
  min?: BusinessDay | "";
  /** A ceiling earlier than today, or, for a plan, any ceiling at all. */
  max?: BusinessDay;
  /** Override when the field must follow a locale other than the UI's. */
  lang?: string;
}) {
  const locale = useLocale();
  const { activityStartsOn } = useFleetTerms();
  const ceiling = plan ? max : (max ?? today);
  const floor = plan || beforeActivity ? min : laterOf(min || null, activityStartsOn);
  return (
    <Input
      type="date"
      lang={lang ?? locale}
      autoComplete="off"
      {...(floor ? { min: floor } : {})}
      {...(ceiling ? { max: ceiling } : {})}
      {...props}
    />
  );
}

/** The later of two floors, either of which may be missing. */
function laterOf(a: BusinessDay | null, b: BusinessDay | null): BusinessDay | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

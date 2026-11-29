"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { cn } from "@/lib/cn";
import { DeclareStandDownForm } from "@/features/fleet/stand-downs/declare-stand-down-form";
import type { DayRow } from "@/features/today/day-row";
import { RodeAgain } from "@/features/today/rode-again";

/**
 * What a card says beyond its entry, where a declaration is the answer
 * rather than a figure:
 *
 * - a day that is due and brought nothing in because the motorcycle is at
 *   the garage is an immobilisation, declared from the day on screen with its
 *   task — offered beside the no-takings form, whose reasons no longer say
 *   "breakdown" or "maintenance" — not a shortfall typed every morning;
 * - takings recorded on a motorcycle declared off the road that day ask
 *   whether it is back, and a yes ends the immobilisation the day before;
 * - takings on the driver's day or a rest day count as collected, with no
 *   target, and the card says so.
 *
 * A motorcycle riding on insurance that has run out is said in the card's
 * header; the one-tap answer, off the road for its papers, is the papers'
 * banner's, above the cards.
 */
export function CardFollowUps({
  row,
  day,
  today,
  settled,
  noTakings,
  className,
}: {
  row: DayRow;
  day: BusinessDay;
  today: BusinessDay;
  /** The day has its entry: nothing is left to declare instead of it. */
  settled: boolean;
  /** The slip is on "Pas de recette": the garage is a declaration, not a reason. */
  noTakings: boolean;
  className?: string | undefined;
}) {
  const t = useTranslations();
  const { owed } = row;
  const standDownId = owed.kind === "STOOD_DOWN" ? owed.standDownId : null;
  const noTarget = owed.kind === "DRIVER" || owed.kind === "REST";
  const declare = owed.kind === "DUE" && !settled && noTakings;
  if (!standDownId && !noTarget && !declare) return null;
  return (
    <div className={cn("mt-3 flex flex-col gap-2", className)}>
      {owed.kind === "STOOD_DOWN" && standDownId ? (
        <Notice tone="warning" testId={`stood-down-takings-${row.number}`}>
          {t("today.stoodDownTakings", {
            reason: enumLabel(t, "standDownReason", owed.reason),
          })}
          <RodeAgain
            standDownId={standDownId}
            since={owed.since}
            day={day}
            today={today}
            number={row.number}
          />
        </Notice>
      ) : null}
      {noTarget ? (
        <Notice tone="info" testId={`no-target-${row.number}`}>
          {t("today.noTargetTakings", { kind: owed.kind })}
        </Notice>
      ) : null}
      {declare ? (
        <LazyDisclosure
          tone="quiet"
          icon="close"
          summary={t("today.declareStandDown")}
          testId={`declare-stand-down-${row.number}`}
        >
          <DeclareStandDownForm
            motorcycle={{ id: row.motorcycleId, number: row.number }}
            today={today}
            day={day}
            testId={`declare-stand-down-form-${row.number}`}
          />
        </LazyDisclosure>
      ) : null}
    </div>
  );
}

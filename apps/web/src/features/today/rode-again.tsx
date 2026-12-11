"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { ReturnToServiceForm } from "@/features/fleet/stand-downs/return-to-service-form";

/**
 * "Elle a roulé": a motorcycle declared off the road that worked on the day
 * on screen after all. Its immobilisation ends the day before — or is voided,
 * when this is its first day — and the task that followed it up is marked
 * done with it, ticked by default: one transaction. The day then asks for its
 * takings like any other, and the card comes back to record them.
 *
 * On the day's screen, which is also where takings typed on an immobilised
 * motorcycle ask whether it is back: the same answer, the same form.
 */
export function RodeAgain({
  standDownId,
  since,
  day,
  today,
  number,
}: {
  standDownId: string;
  since: BusinessDay;
  /** The day on screen: the first day it rode again. */
  day: BusinessDay;
  today: BusinessDay;
  number: number;
}) {
  const t = useTranslations();
  return (
    <LazyDisclosure
      tone="quiet"
      icon="check"
      summary={t("standDown.rodeAgain")}
      className="basis-full"
      testId={`rode-again-${number}`}
    >
      <p className="text-ink-faint mb-3 text-xs">{t("standDown.rodeAgainHelp")}</p>
      <ReturnToServiceForm
        standDownId={standDownId}
        since={since}
        today={today}
        day={day}
        submitLabel={t("standDown.rodeAgainSubmit", { number })}
        testId={`rode-again-form-${number}`}
      />
    </LazyDisclosure>
  );
}

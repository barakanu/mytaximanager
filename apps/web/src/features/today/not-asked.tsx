"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Plate } from "@/components/domain/plate";
import { Joined } from "@/components/domain/row-parts";
import { Button } from "@/components/ui/button";
import { RecordList } from "@/components/ui/record-row";
import { SectionHeader } from "@/components/ui/page";
import { formatDay } from "@/lib/day";
import type { DayOwed, DayReadRow } from "@/features/today/day-row";
import { RodeAgain } from "@/features/today/rode-again";

/**
 * The motorcycles the day does not ask for their takings, apart from the
 * cards, each with why: at the garage since a day, the driver's day, a rest
 * day (`expectationOf`). Nothing to tap: a motorcycle declared off the road is
 * not asked "did it work?" every morning it is there, and neither the day's
 * total nor the evening reminder counts it.
 *
 * Quiet on purpose — a line each, in the muted ink — so the cards that still
 * want an entry stay the first thing the eye lands on.
 *
 * What the manager can say about one of them is on its line, and nothing is
 * typed for its own sake: a motorcycle at the garage that rode after all is
 * put back on the road from that day ("Elle a roulé"), and its card comes
 * back to be recorded; takings on the driver's day or a rest day open its
 * card on request, and the card says they count with no target.
 */
export function NotAsked({
  rows,
  manage,
}: {
  rows: readonly Pick<DayReadRow, "motorcycleId" | "number" | "make" | "owed">[];
  /** The manager's answers, for the day on screen; a reader has none. */
  manage?: {
    readonly day: BusinessDay;
    readonly today: BusinessDay;
    /** Opens the card of a motorcycle the day did not ask, to record its takings. */
    readonly onRecordAnyway: (motorcycleId: string) => void;
  };
}) {
  const t = useTranslations();
  const format = useFormatter();

  const why = (owed: DayOwed) => {
    switch (owed.kind) {
      case "STOOD_DOWN":
        return [
          t("standDown.since", { date: formatDay(format, owed.since) }),
          enumLabel(t, "standDownReason", owed.reason),
        ];
      case "DRIVER":
      case "REST":
        return [enumLabel(t, "dayKind", owed.kind)];
      default:
        return [];
    }
  };

  return (
    <section className="mt-4 flex flex-col gap-3" data-testid="not-asked">
      <SectionHeader title={t("today.notAskedTitle")} help={t("today.notAskedHelp")} />
      <RecordList label={t("today.notAskedTitle")}>
        {rows.map((row) => (
          <li
            key={row.motorcycleId}
            data-testid={`not-asked-${row.number}`}
            data-owed={row.owed.kind}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3"
          >
            <Plate number={row.number} size="sm" className="opacity-70" />
            <span className="min-w-0 flex-1">
              <span className="text-ink-muted block text-sm font-medium">{row.make}</span>
              <span className="text-ink-faint block text-xs">
                <Joined parts={why(row.owed)} />
              </span>
            </span>
            {manage && row.owed.kind === "STOOD_DOWN" && row.owed.standDownId ? (
              <RodeAgain
                standDownId={row.owed.standDownId}
                since={row.owed.since}
                day={manage.day}
                today={manage.today}
                number={row.number}
              />
            ) : null}
            {manage && (row.owed.kind === "DRIVER" || row.owed.kind === "REST") ? (
              <Button
                variant="ghost"
                size="sm"
                className="basis-full justify-start sm:basis-auto"
                data-testid={`record-anyway-${row.number}`}
                onClick={() => manage.onRecordAnyway(row.motorcycleId)}
              >
                {t("today.recordAnyway")}
              </Button>
            ) : null}
          </li>
        ))}
      </RecordList>
    </section>
  );
}

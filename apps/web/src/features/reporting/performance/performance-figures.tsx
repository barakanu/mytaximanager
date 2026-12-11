import { getTranslations } from "next-intl/server";
import type { Performance } from "@mtm/domain";
import { CurrencyName, Money, Percent } from "@/components/domain/money";
import { Disclosure } from "@/components/ui/disclosure";
import { SectionHeader } from "@/components/ui/page";
import { Stat } from "@/components/ui/stat";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { cn } from "@/lib/cn";
import { completenessTone, targetTone } from "@/lib/quality";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The period's rate, and what it is made of.
 *
 * The rate is the one figure drawn large. Under it the sum it divides — what
 * came in, what was due — and what the gap cost, exact, as a tally; the
 * capacity it was adjusted from is folded under that. Then the period's
 * motorcycle days as one bar cut in four — worked, lost, stood down by
 * decision, not recorded — where six tiles gave six counts to add up by eye.
 */
export async function PerformanceFigures({ overall }: { overall: Performance }) {
  const t = await getTranslations();
  const { settings } = await loadFleetTerms();
  const beatenBy = -overall.shortfall;

  return (
    <>
      <Stat
        data-testid="performance-adjusted-rate"
        label={t("performance.adjustedRate")}
        value={<Percent value={overall.adjustedRate} />}
        help={t("performance.adjustedRateHelp")}
        tone={targetTone(overall.adjustedRate, settings)}
        emphasis
      />

      <Tally head={{ label: t("performance.title"), amount: <CurrencyName /> }}>
        <TallyBody>
          <TallyRow
            testId="performance-actual"
            label={t("performance.actual")}
            amount={<Money amount={overall.actual} bare />}
          />
          <TallyRow
            label={t("performance.adjustedTarget")}
            help={t("performance.adjustedTargetHelp")}
            amount={<Money amount={overall.adjustedTarget} bare />}
          />
        </TallyBody>
        <TallyTotal
          testId="performance-shortfall"
          label={beatenBy > 0 ? t("performance.aboveTargetLabel") : t("performance.shortfall")}
          amount={<Money amount={Math.abs(overall.shortfall)} bare />}
          tone={overall.shortfall > 0 ? "critical" : beatenBy > 0 ? "positive" : "default"}
        />
      </Tally>

      {/* The ceiling, folded: what the fleet could have brought in had nothing
          been stood down on purpose, for the reader who wants it. */}
      <Disclosure summary={t("performance.capacity")} icon="performance" tone="quiet">
        <Tally head={{ label: t("performance.capacity"), amount: <CurrencyName /> }}>
          <TallyBody>
            <TallyRow
              label={t("performance.grossTarget")}
              help={t("performance.grossTargetHelp")}
              amount={<Money amount={overall.grossTarget} bare />}
            />
            <TallyRow
              label={t("performance.grossRate")}
              amount={<Percent value={overall.grossRate} />}
            />
          </TallyBody>
        </Tally>
      </Disclosure>

      <PeriodDays overall={overall} tone={completenessTone(overall.completenessRate, settings)} />
    </>
  );
}

const UNRECORDED_INK: Record<ReturnType<typeof completenessTone>, string> = {
  default: "text-ink",
  positive: "text-positive",
  warning: "text-warning",
  critical: "text-critical",
};

/**
 * The period's motorcycle days, as one bar cut in the four ways a day can
 * go, each part with its count beside its colour.
 */
async function PeriodDays({
  overall,
  tone,
}: {
  overall: Performance;
  tone: ReturnType<typeof completenessTone>;
}) {
  const t = await getTranslations();
  const parts = [
    {
      key: "worked",
      label: t("performance.dayWorked"),
      days: overall.daysWorked,
      fill: "bg-positive",
    },
    { key: "lost", label: t("performance.dayLost"), days: overall.daysLost, fill: "bg-critical" },
    {
      key: "planned",
      label: t("performance.dayStoodDown"),
      days: overall.plannedStandDownDays,
      fill: "bg-ink-faint",
    },
    {
      key: "unrecorded",
      label: t("performance.dayUnrecorded"),
      days: overall.unrecordedDays,
      fill: "bg-warning",
    },
  ] as const;
  const total = Math.max(overall.operableDays, 1);

  return (
    <section className="flex flex-col gap-3" data-testid="performance-days">
      <SectionHeader
        title={t("performance.periodDays")}
        help={t("performance.periodDaysHelp")}
        description={t("performance.daysSplit", { operable: overall.operableDays })}
      />
      <div aria-hidden className="bg-surface-3 flex h-3 w-full overflow-hidden rounded-full">
        {parts.map((part) =>
          part.days > 0 ? (
            <span
              key={part.key}
              className={cn("h-full", part.fill)}
              style={{ width: `${(part.days / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        {parts.map((part) => (
          <div key={part.key} className="flex items-baseline gap-2">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", part.fill)} />
            <dt className="text-ink-muted min-w-0">{part.label}</dt>
            <dd
              className={cn(
                "ml-auto font-semibold tabular-nums",
                part.key === "unrecorded" ? UNRECORDED_INK[tone] : "text-ink",
              )}
            >
              {part.days}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

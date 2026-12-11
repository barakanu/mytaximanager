"use client";

import { useTranslations } from "next-intl";
import { type BusinessDay, type DayEntry, suggestedEntryFor } from "@mtm/domain";
import { Button, ButtonLink } from "@/components/ui/button";
import { assignRiderHref } from "@/lib/routes";
import type { DayRow } from "@/features/today/day-row";
import type { Mode } from "@/features/today/card/use-entry-form";

/**
 * The buttons a day opens with: the likeliest entry in one tap, and a way in
 * to the form for everything else.
 *
 * Which entry is likeliest is the domain's (`suggestedEntryFor`), read off
 * what the day owes before anyone taps. The one-tap button is the bright one
 * and the first a finger reaches, so what the bright button records has to
 * be what most likely happened. A motorcycle at the garage has no card to
 * tap at all: its stand-down answers for the day. Nor is a day without a
 * driver typed as "no takings, no driver": the rule already counts it as a
 * loss, so its card offers the rider instead.
 *
 * `onRun` is the card's own `run`, so an entry still leaves through the one
 * path that queues it; `onMode` only decides which form the card then shows.
 */
export function QuickActions({
  lead,
  row,
  day,
  busy,
  money,
  onRun,
  onMode,
}: {
  /**
   * This card is the next one to record: its bright button is the screen's
   * one primary action. On the cards after it the same button is the
   * secondary one — the same words, the same place, a step quieter.
   */
  lead: boolean;
  row: DayRow;
  /** The day on screen: a rider put on the motorcycle from here rides from it. */
  day: BusinessDay;
  busy: boolean;
  /** An amount as text, as the card prints it. */
  money: (minorUnits: number) => string;
  onRun: (entry: DayEntry, origin: "tap") => Promise<void>;
  onMode: (mode: Exclude<Mode, "idle">) => void;
}) {
  const t = useTranslations();

  // Nobody on duty: the rule already counts the day as a loss. Collect stays
  // the bright tap (the evening's job); assigning a rider sits beside it.
  const assign = suggestedEntryFor(row.owed.kind).kind === "ASSIGN_DRIVER";

  return (
    <div className="mt-4 flex flex-col gap-2">
      {assign ? (
        <p className="text-ink-faint text-xs" data-testid="no-driver-loss">
          {t("today.noDriverLoss")}
        </p>
      ) : null}
      <Button
        data-testid="collect-full"
        data-card-primary
        size="lg"
        icon="check"
        block
        variant={lead ? "primary" : "secondary"}
        busy={busy}
        onClick={() =>
          void onRun({ amount: row.dailyTarget, type: "FULL_DAY", reason: null, note: null }, "tap")
        }
      >
        {t("today.collectFull", { amount: money(row.dailyTarget) })}
      </Button>
      {assign ? (
        <ButtonLink
          href={assignRiderHref(row.motorcycleId, day)}
          data-testid="assign-driver"
          variant="secondary"
          size="lg"
          icon="drivers"
          block
        >
          {t("today.assignDriver")}
        </ButtonLink>
      ) : null}
      {/* The two other answers, as quiet text under the bright button: a slip with
          three boxed buttons on it was three things to weigh before the tap
          that records nine days in ten. */}
      <div className="grid grid-cols-2 gap-2">
        <Button data-testid="record-other" variant="ghost" onClick={() => onMode("amount")}>
          {t("today.recordOther")}
        </Button>
        <Button data-testid="record-none" variant="ghost" onClick={() => onMode("none")}>
          {t("today.noRevenue")}
        </Button>
      </div>
    </div>
  );
}

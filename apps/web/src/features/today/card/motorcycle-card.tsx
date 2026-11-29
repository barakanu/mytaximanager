"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type BusinessDay, type DayEntry } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Plate } from "@/components/domain/plate";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { FormAlert } from "@/components/ui/form-alert";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { cn } from "@/lib/cn";
import { driverName } from "@/lib/names";
import { translateMessage } from "@/lib/messages";
import { reportFormatter } from "@/lib/report-format";
import { MOTORCYCLE_STATUS_TONE } from "@/lib/status-tone";
import { RepaymentForm } from "@/features/ledger/forms/repayment-form";
import { CardBadge } from "@/features/today/card/card-badge";
import { CardFollowUps } from "@/features/today/card/card-follow-ups";
import { EntryForm } from "@/features/today/card/entry-form";
import { QuickActions } from "@/features/today/card/quick-actions";
import { RecordedDay } from "@/features/today/card/recorded-day";
import { type Origin, useEntryForm } from "@/features/today/card/use-entry-form";
import type { DayRow } from "@/features/today/day-row";
import type { CardState } from "@/features/today/use-day-entries";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * One motorcycle's day.
 *
 * The common case — a driver hands over the full amount — is one tap. Anything
 * else asks for a reason, because a shortfall without a reason is a number
 * nobody can act on three months later.
 *
 * The card is the slip's frame: its title, its state, the one-tap buttons or
 * the form (`useEntryForm` holds what is typed), a refusal, and the driver's
 * open advances under it all — folded away while the form is open, which
 * collects one out of the money handed over (`RetentionFields`).
 */
export function MotorcycleCard({
  day,
  today,
  row,
  state,
  lead,
  onRecord,
  focusRef,
}: {
  /** The day on screen: what the card declares is declared from it. */
  day: BusinessDay;
  /** The fleet's today: a repayment is collected now, whatever day is on screen. */
  today: BusinessDay;
  row: DayRow;
  state: CardState;
  /** The first card still to record: its one-tap button is the screen's primary action. */
  lead: boolean;
  onRecord: (entry: DayEntry, mode: Origin) => Promise<boolean>;
  /** Where focus lands when this card is the next one to record. */
  focusRef: (element: HTMLElement | null) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { currency } = useFleetTerms();
  const money = reportFormatter({
    locale,
    currency,
    format: useFormatter(),
    t,
  }).exact;
  const slip = useEntryForm({ row, state, onRecord });
  const { refusal } = slip;
  const settled = state.kind === "open" ? null : state.entry;
  const titleId = `motorcycle-${row.number}-title`;

  return (
    <section
      ref={focusRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-testid={`motorcycle-${row.number}`}
      className={cn(
        "rounded-panel bg-surface-1 transition-colors outline-none",
        "focus-visible:ring-accent focus-visible:ring-2",
        // An unrecorded motorcycle is a card with its buttons in it; a
        // recorded one folds to a row, which brings its own padding.
        settled ? undefined : "p-4",
      )}
    >
      {settled ? (
        <RecordedDay row={row} settled={settled} state={state} titleId={titleId} money={money} />
      ) : (
        <header className="flex items-start gap-3">
          {/* The plate and the rider, which is how a motorcycle is called out
              across the yard; the make is small under them. */}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-ink flex min-w-0 items-center gap-3">
              <Plate number={row.number} />
              <span className="truncate text-base font-semibold">
                {row.driver ? driverName(row.driver.name, t) : t("today.noDriver")}
              </span>
            </h2>
            <p className="text-ink-faint mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span>{row.make}</span>
              {/* Said on the card, answered once in the papers' banner above
                  the cards: a button on every card was a second banner.
                  The rider's missing paper is the same kind of label. */}
              {row.uninsured && row.owed.kind !== "STOOD_DOWN" ? (
                <span
                  className="text-critical inline-flex items-center gap-1 font-medium"
                  data-testid={`uninsured-${row.number}`}
                >
                  <Icon name="alert" size="1.1em" />
                  {t("today.uninsured")}
                </span>
              ) : null}
              {row.uncoveredRider && row.owed.kind !== "STOOD_DOWN" ? (
                <span
                  className="text-critical inline-flex items-center gap-1 font-medium"
                  data-testid={`uncovered-rider-${row.number}`}
                >
                  <Icon name="alert" size="1.1em" />
                  {t("today.uncoveredRider")}
                </span>
              ) : null}
            </p>
            {row.repaidApart > 0 ? (
              <p className="text-ink-muted mt-1 text-xs" data-testid="repaid-apart">
                {t("retention.repaidApart", { amount: money(row.repaidApart) })}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <CardBadge state={state} />
            {row.status !== "ACTIVE" ? (
              <Badge tone={MOTORCYCLE_STATUS_TONE[row.status]}>
                {enumLabel(t, "motorcycleStatus", row.status)}
              </Badge>
            ) : null}
          </div>
        </header>
      )}

      {settled ? null : slip.mode === "idle" ? (
        <QuickActions
          lead={lead}
          row={row}
          day={day}
          busy={slip.busy}
          money={money}
          onRun={slip.run}
          onMode={slip.setMode}
        />
      ) : (
        <EntryForm slip={slip} dailyTarget={row.dailyTarget} money={money} />
      )}

      <CardFollowUps
        row={row}
        day={day}
        today={today}
        settled={settled !== null}
        noTakings={slip.mode === "none"}
        className={settled ? "mx-4 mb-3" : undefined}
      />

      {refusal ? (
        <FormAlert ref={slip.refusalRef} className="mt-3">
          {translateMessage(t, refusal.key, refusal.params, locale)}
          {/* The day was recorded elsewhere: the figure the books hold,
              beside the one just typed, is what decides between them. */}
          {refusal.key === "validation.revenueAlreadyRecorded" &&
          typeof refusal.params?.recordedAmount === "number" ? (
            <span className="text-ink basis-full" data-testid="already-recorded-amount">
              {t("sync.alreadyRecordedAmount", { amount: money(refusal.params.recordedAmount) })}
            </span>
          ) : null}
        </FormAlert>
      ) : null}

      {/* The driver's advances, each to collect on its own — not while the
          form is open, whose own section collects one out of the takings. */}
      {row.advances.length > 0 && (settled !== null || slip.mode === "idle") ? (
        <div
          className={cn(
            "border-line flex flex-col gap-2 border-t",
            settled ? "mx-4 pt-1 pb-2" : "mt-4 pt-3",
          )}
        >
          {row.advances.map((advance) => (
            <LazyDisclosure
              key={advance.debtId}
              testId={`collect-advance-${row.number}`}
              summary={t(advance.kind === "ARREARS" ? "today.shortfallOwed" : "today.openAdvance", {
                amount: money(advance.outstanding),
              })}
              icon="plus"
              tone="quiet"
            >
              <RepaymentForm
                debtId={advance.debtId}
                openedOn={advance.openedOn}
                today={today}
                isAdvance
              />
            </LazyDisclosure>
          ))}
        </div>
      ) : null}
    </section>
  );
}

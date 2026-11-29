"use client";

import { type ReactNode, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { BusinessDay, WeekKinds } from "@mtm/domain";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, Notice } from "@/components/ui/page";
import { formatDay } from "@/lib/day";
import { useEntryDay } from "@/lib/offline/use-entry-day";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { MotorcycleCard } from "@/features/today/card/motorcycle-card";
import { DaySummary } from "@/features/today/day-summary";
import { type DayRow, isAsked, owedOn } from "@/features/today/day-row";
import { NotAsked } from "@/features/today/not-asked";
import { UndoBar } from "@/features/today/undo-bar";
import { dayTally } from "@/features/today/day-tally";
import { useDayEntries } from "@/features/today/use-day-entries";

/**
 * The screen the manager opens every day.
 *
 * Nothing here waits for the network. A recorded entry is on the device from
 * the tap and is sent from there; if it cannot go out it waits in the
 * on-device queue, and the card says so — "on this device" is not "recorded",
 * and a manager who cannot tell the two apart records the same day twice.
 *
 * After each entry, focus moves on to the next motorcycle still to record, so
 * a run through the fleet is a run of taps rather than a hunt down the page.
 *
 * Only the motorcycles the day asks for their takings get a card: one at the
 * garage, on the driver's day or on a rest day is listed apart, with why
 * (`expectationOf`), and with the manager's answer: "Elle a roulé" for one at
 * the garage, a card on request for takings on a day that asks none. One that
 * has an entry all the same keeps its card, so what was recorded is never
 * hidden.
 */
export function DayEntry({
  day: serverDay,
  today,
  renderedAsToday,
  ownerId,
  hasFleet,
  week,
  rows: serverRows,
  alerts,
}: {
  day: BusinessDay;
  /** The fleet's today, for what is collected now whatever day is on screen. */
  today: BusinessDay;
  /** Rendered for the fleet's today, rather than for a day chosen with `?day=`. */
  renderedAsToday: boolean;
  ownerId: string;
  /** Whether the fleet has any motorcycle at all, in service that day or not. */
  hasFleet: boolean;
  /** The week in force on the day rendered, for a page reopened on a later one. */
  week: WeekKinds;
  rows: readonly DayRow[];
  /** What cannot wait, drawn between the day's total and its cards. */
  alerts?: ReactNode;
}) {
  const t = useTranslations("today");
  const format = useFormatter();
  const { day, snapshot } = useEntryDay(serverDay, renderedAsToday);

  // A page rendered for a day that is over — kept for a start with no network,
  // or left open past midnight — knows the fleet, not what today holds yet:
  // nothing is recorded, and what each motorcycle owes is read again for the
  // day it is now, from what the page carries (`owedOn`).
  const rows = snapshot
    ? serverRows.map((row) => ({
        ...row,
        recorded: null,
        repaidApart: 0,
        owed: owedOn(row, day, week),
      }))
    : serverRows;

  return (
    <>
      {snapshot ? (
        <Notice tone="warning">
          <span data-testid="day-snapshot">
            {t("snapshotNotice", {
              day: formatDay(format, day, "dayFullNoYear"),
              rendered: formatDay(format, serverDay, "dayLongNoYear"),
            })}
          </span>
        </Notice>
      ) : null}
      {/* Keyed by day: what this screen remembers sending belongs to the day
          it was sent for, and must not follow the manager to the next one. */}
      <EntriesForDay
        key={day}
        day={day}
        today={today}
        isToday={renderedAsToday}
        ownerId={ownerId}
        hasFleet={hasFleet}
        rows={rows}
        alerts={alerts}
      />
    </>
  );
}

function EntriesForDay({
  day,
  today,
  isToday,
  ownerId,
  hasFleet,
  rows,
  alerts,
}: {
  day: BusinessDay;
  today: BusinessDay;
  alerts: ReactNode;
  /**
   * The screen records for the fleet's today — whether the page was rendered
   * for it or kept and reopened on it — rather than for a day chosen with
   * `?day=`, which is the one the summary has to restate.
   */
  isToday: boolean;
  ownerId: string;
  hasFleet: boolean;
  rows: readonly DayRow[];
}) {
  const t = useTranslations("today");
  const format = useFormatter();
  const { activityStartsOn } = useFleetTerms();
  const { states, record, undo, undoable, closeUndo } = useDayEntries(day, ownerId, rows);
  const cards = useRef(new Map<string, HTMLElement>());
  const summary = useRef<HTMLElement>(null);
  // A card for what the day asks, and for anything already entered; the
  // rest are listed apart, with why.
  const hasEntry = (row: DayRow) => {
    const state = states.get(row.motorcycleId);
    return state !== undefined && state.kind !== "open";
  };
  // The driver's day and a rest day are not asked, but takings on one are
  // still recorded when the manager opens its card: they count as collected,
  // with no target, and the card says so.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const asked = rows.filter(
    (row) => isAsked(row.owed) || hasEntry(row) || opened.has(row.motorcycleId),
  );
  const quiet = rows.filter((row) => !asked.includes(row));

  /**
   * Focuses a card's one-tap button once the card shows it — the render that
   * reopens an undone card follows the queue, a frame or a few later — or the
   * card itself if it never does.
   */
  const focusCard = (motorcycleId: string, framesLeft = 30) => {
    requestAnimationFrame(() => {
      const card = cards.current.get(motorcycleId);
      const primary = card?.querySelector<HTMLElement>("[data-card-primary]");
      if (primary) primary.focus();
      else if (framesLeft > 0) focusCard(motorcycleId, framesLeft - 1);
      else card?.focus();
    });
  };

  /** Moves focus to the first motorcycle after `from` still waiting for an entry. */
  const focusNextOpen = (from: string) => {
    const start = asked.findIndex((row) => row.motorcycleId === from);
    const ordered = [...asked.slice(start + 1), ...asked.slice(0, Math.max(start, 0))];
    const next = ordered.find((row) => states.get(row.motorcycleId)?.kind === "open");
    if (next) focusCard(next.motorcycleId);
    // Nothing left to record: the summary, which now says so.
    else requestAnimationFrame(() => summary.current?.focus());
  };

  const tally = dayTally(rows, states);
  // The next motorcycle to record, top down: the one card whose button wears
  // the accent. Six bright buttons were six things asking to be pressed first.
  const lead = asked.find((row) => (states.get(row.motorcycleId)?.kind ?? "open") === "open");

  return (
    // The mark `public/sw.js` looks for before it keeps the day's page for a
    // start with no network: only this screen records, and only this screen
    // notices that the day it was rendered for is over. A page cannot set a
    // response header, so it is said here; `service-worker.test.ts` holds the
    // two spellings together.
    <div className="flex flex-col gap-4" data-mtm-keep-offline="day-entry">
      {/* The day's total first, over the cards it adds up: how far through
          the round the manager is, and what is still owed, is the first
          thing read on opening the screen and the place focus comes back to
          once the last card is recorded. It used to follow the cards, two
          screens down a phone. */}
      {rows.length > 0 ? (
        <DaySummary
          ref={summary}
          day={day}
          today={today}
          isToday={isToday}
          collected={tally.collected}
          target={tally.target}
          remaining={tally.remaining}
          total={tally.total}
        />
      ) : null}
      {alerts}

      <div className="grid gap-3 md:grid-cols-2">
        {asked.map((row) => (
          <MotorcycleCard
            key={row.motorcycleId}
            day={day}
            today={today}
            row={row}
            state={states.get(row.motorcycleId) ?? { kind: "open", refusal: null }}
            lead={row === lead}
            focusRef={(element) => {
              if (element) cards.current.set(row.motorcycleId, element);
              else cards.current.delete(row.motorcycleId);
            }}
            onRecord={async (entry, mode) => {
              const kept = await record(row, entry, mode);
              if (kept) focusNextOpen(row.motorcycleId);
              return kept;
            }}
          />
        ))}
      </div>

      {quiet.length > 0 ? (
        <NotAsked
          rows={quiet}
          manage={{
            day,
            today,
            onRecordAnyway: (motorcycleId) => {
              setOpened((current) => new Set(current).add(motorcycleId));
              focusCard(motorcycleId);
            },
          }}
        />
      ) : null}

      {/* Nothing to record. The one next act is adding a motorcycle; a driver
          and the day's takings follow on their own screens. Before the
          activity began there is nothing to do at all, and the screen says
          when it begins instead. */}
      {rows.length === 0 && activityStartsOn !== null && day < activityStartsOn ? (
        <div data-testid="before-activity">
          <EmptyState
            title={t("activityStartsOn", {
              date: formatDay(format, activityStartsOn, "dayLong"),
            })}
          />
        </div>
      ) : rows.length === 0 ? (
        <div data-testid={hasFleet ? "none-in-service" : "no-motorcycles"}>
          <EmptyState
            title={hasFleet ? t("noneInService") : t("noMotorcycles")}
            action={
              <ButtonLink
                href={hasFleet ? "/fleet" : "/fleet/new"}
                variant="primary"
                icon={hasFleet ? "fleet" : "plus"}
              >
                {hasFleet ? t("openFleet") : t("addMotorcycle")}
              </ButtonLink>
            }
          />
        </div>
      ) : null}

      {undoable ? (
        <UndoBar
          key={undoable.motorcycleId}
          undoable={undoable}
          onUndo={async () => {
            if (await undo(undoable.motorcycleId)) focusCard(undoable.motorcycleId);
          }}
          onExpire={closeUndo}
        />
      ) : null}
    </div>
  );
}

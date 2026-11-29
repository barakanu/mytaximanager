"use client";

import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@mtm/domain";
import { ForeignMoney } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/ui/meter";
import { textLinkClass } from "@/components/ui/text-link";

const FRANCS = { code: "XOF", minorUnitExponent: 0 } as const;

/** What each motorcycle in service owes in a day. */
const DAILY = 6_000;

/** The four motorcycles in service, two of them handed over when the visitor arrives. */
const RIDERS = [
  { number: 1, driver: "previewDriver1", handedOver: true },
  { number: 2, driver: "previewDriver2", handedOver: true },
  { number: 3, driver: "previewDriver3", handedOver: false },
  { number: 4, driver: "previewDriver4", handedOver: false },
] as const;

/** At the garage: no card to tap, and nothing owed for the day. */
const STOOD_DOWN = { number: 5, driver: "previewDriver5" } as const;

const FIRST_EVENING = new Set<number>(
  RIDERS.filter((rider) => rider.handedOver).map((rider) => rider.number),
);

/**
 * The day screen as a visitor first meets it, and the one gesture it exists
 * for: tap a motorcycle's button when its driver hands over, and watch the
 * total reach the target.
 *
 * Drawn from the product's own parts and held to its rules: the next
 * motorcycle to record carries the bright button and the one after it the
 * quiet one, a recorded motorcycle folds to a row, and the bar counts
 * motorcycles. Nothing leaves the page; "start again" puts the evening back.
 */
export function DayPreview() {
  const t = useTranslations("marketing");
  const day = useTranslations("today");
  const locale = useLocale();
  const money = (amount: number) => formatMoney(amount, FRANCS, locale);
  const [handedOver, setHandedOver] = useState<ReadonlySet<number>>(FIRST_EVENING);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const summary = useRef<HTMLDivElement>(null);

  const remaining = RIDERS.filter((rider) => !handedOver.has(rider.number));
  const lead = remaining[0]?.number;
  const complete = remaining.length === 0;

  function collect(number: number) {
    const next = new Set(handedOver).add(number);
    setHandedOver(next);
    // Where the real screen sends focus: the next card to record, or the
    // total once there is none. Without scrolling, so the page stays put.
    const following = RIDERS.find((rider) => !next.has(rider.number));
    requestAnimationFrame(() =>
      (following ? buttons.current.get(following.number) : summary.current)?.focus({
        preventScroll: true,
      }),
    );
  }

  return (
    <section
      aria-label={t("previewLabel")}
      className="bg-canvas ring-line shadow-raised rounded-panel mx-auto flex w-full max-w-sm flex-col gap-4 p-4 ring-1"
      data-testid="day-preview"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ink text-lg font-semibold">{day("title")}</span>
        <span className="text-ink-faint text-sm">{t("previewDate")}</span>
      </div>

      <div ref={summary} tabIndex={-1} className="flex flex-col outline-none">
        <span className="text-ink-muted text-sm">{day("dayTotal")}</span>
        <span className="figure text-ink mt-1 text-2xl" aria-live="polite">
          <ForeignMoney amount={handedOver.size * DAILY} currency={FRANCS} />
        </span>
        <Meter
          value={handedOver.size}
          max={RIDERS.length}
          label={day("recordedCount", { done: handedOver.size, total: RIDERS.length })}
          tone={complete ? "positive" : "ink"}
          className="mt-4"
        />
        <span className="text-ink-faint mt-2 flex flex-wrap justify-between gap-x-3 text-xs">
          <span className="tabular-nums">
            {t("previewTarget", { amount: money(RIDERS.length * DAILY) })}
          </span>
          <span className={complete ? "text-positive" : "text-ink-muted"}>
            {complete ? day("allRecorded") : day("remaining", { count: remaining.length })}
          </span>
        </span>
      </div>

      <ol className="flex flex-col gap-2">
        {RIDERS.map((rider) =>
          handedOver.has(rider.number) ? (
            <li
              key={rider.number}
              className="bg-surface-1 rounded-panel flex items-center gap-3 px-4 py-3"
            >
              <Plate number={rider.number} />
              <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <span className="text-ink max-w-full truncate text-sm font-medium">
                  {t(rider.driver)}
                </span>
                <Badge tone="positive" icon="check">
                  {t("previewSaved")}
                </Badge>
              </span>
              <span className="text-ink text-sm font-semibold tabular-nums">{money(DAILY)}</span>
            </li>
          ) : (
            <li key={rider.number} className="bg-surface-1 rounded-panel flex flex-col gap-3 p-4">
              <span className="text-ink flex items-center gap-3">
                <Plate number={rider.number} />
                <span className="truncate text-base font-semibold">{t(rider.driver)}</span>
              </span>
              <Button
                ref={(element) => {
                  if (element) buttons.current.set(rider.number, element);
                  else buttons.current.delete(rider.number);
                }}
                variant={rider.number === lead ? "primary" : "secondary"}
                icon="check"
                block
                onClick={() => collect(rider.number)}
              >
                {day("collectFull", { amount: money(DAILY) })}
              </Button>
            </li>
          ),
        )}
        <li className="bg-surface-1 rounded-panel flex items-center gap-3 px-4 py-3">
          <Plate number={STOOD_DOWN.number} />
          <span className="flex min-w-0 flex-col">
            <span className="text-ink truncate text-sm font-medium">{t(STOOD_DOWN.driver)}</span>
            <span className="text-ink-faint text-xs">{t("previewGarage")}</span>
          </span>
        </li>
      </ol>

      <div className="flex flex-col items-start text-sm">
        <p className={complete ? "text-ink" : "text-ink-muted"}>
          {complete ? t("previewDone") : t("previewHint")}
        </p>
        {complete ? (
          <button
            type="button"
            className={textLinkClass({ standalone: true })}
            onClick={() => {
              setHandedOver(FIRST_EVENING);
              requestAnimationFrame(() =>
                buttons.current.get(RIDERS.find((rider) => !rider.handedOver)!.number)?.focus({
                  preventScroll: true,
                }),
              );
            }}
          >
            {t("previewReplay")}
          </button>
        ) : null}
      </div>
    </section>
  );
}

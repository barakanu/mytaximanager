"use client";

import { useEffect, useState, type MouseEvent } from "react";
import type { Route } from "next";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { MUTATION_REUSED_KEY } from "@mtm/domain/sync";
import { nextAttemptAmong } from "@mtm/domain/offline/backoff";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Money } from "@/components/domain/money";
import { cn } from "@/lib/cn";
import { translateMessage } from "@/lib/messages";
import type { PendingItem, QueueRow, RefusedItem } from "@/lib/offline/queue-view";
import { dayHref } from "@/lib/routes";
import { formatDay } from "@/lib/day";
import { reportFormatter } from "@/lib/report-format";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * The rows that show what is on the device: waiting to go, or refused.
 *
 * Three screens draw them — the sync badge's panel, "on this device" under a
 * list, a record's own documents — and the manager must recognise the same
 * entry in each. Drawn here once so that they do.
 */

/** How long a discard stays armed before it disarms itself. */
const CONFIRM_WINDOW_MS = 8_000;

type QueueState = QueueRow["state"];

function StateBadge({ state }: { state: QueueState }) {
  const t = useTranslations("sync");
  switch (state) {
    case "held":
      return <Badge tone="neutral">{t("stateHeld")}</Badge>;
    case "waiting":
      return (
        <Badge tone="info" icon="sync">
          {t("stateWaiting")}
        </Badge>
      );
    case "refused":
      return (
        <Badge tone="critical" icon="alert">
          {t("stateRefused")}
        </Badge>
      );
  }
}

/** One item still to be sent: what it is, when it is dated, what holds it. */
export function PendingRow({
  item,
  testId = "pending-item",
  className,
}: {
  item: PendingItem;
  testId?: string;
  className?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const label = t(item.labelKey);

  return (
    <li data-testid={testId} className={cn("flex items-start justify-between gap-3", className)}>
      <span className="min-w-0">
        <span className="text-ink block truncate">{item.detail ?? label}</span>
        <span className="text-ink-faint flex flex-wrap gap-x-2 text-xs">
          {item.detail ? <span>{label}</span> : null}
          {item.day ? <span className="tabular-nums">{formatDay(format, item.day)}</span> : null}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {item.amount !== null ? (
          <Money amount={item.amount} className="text-ink font-medium" />
        ) : null}
        <StateBadge state={item.state} />
      </span>
    </li>
  );
}

/**
 * What is waiting, when the queue will try again, and a way not to wait.
 *
 * The countdown ticks by the second while something is ahead: a "next attempt
 * in 2 min" that never changes reads as stuck, which is what it is there to
 * disprove. "Send now" is the manager overriding the device's backoff — never
 * an undo window, and never offered when there is no network to send on.
 */
export function PendingList({
  items,
  sendable,
  sending,
  onSend,
}: {
  items: readonly PendingItem[];
  /** Whether "send now" is offered: there is a network, and the session may send. */
  sendable: boolean;
  sending: boolean;
  onSend: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const [now, setNow] = useState(() => Date.now());
  const next = nextAttemptAmong(
    items.map((item) => item.nextAttemptAt),
    now,
  );

  useEffect(() => {
    if (next === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [next]);

  const secondsLeft = next === null ? null : Math.max(1, Math.ceil((next - now) / 1_000));

  return (
    <>
      <ul className="divide-line/60 mt-2 flex max-h-80 flex-col divide-y overflow-y-auto text-xs">
        {items.map((item) => (
          <PendingRow key={item.id} item={item} className="py-2 first:pt-0 last:pb-0" />
        ))}
      </ul>
      {secondsLeft !== null ? (
        <p className="text-ink-faint mt-3 text-xs" data-testid="next-attempt">
          {t("sync.nextAttemptIn", {
            duration:
              secondsLeft >= 60
                ? format.number(Math.ceil(secondsLeft / 60), {
                    style: "unit",
                    unit: "minute",
                    unitDisplay: "short",
                  })
                : format.number(secondsLeft, {
                    style: "unit",
                    unit: "second",
                    unitDisplay: "short",
                  }),
          })}
        </p>
      ) : null}
      {sendable ? (
        <div className="mt-3 flex justify-end">
          <Button
            size="sm"
            variant="primary"
            icon="sync"
            busy={sending}
            data-testid="send-now"
            onClick={onSend}
          >
            {t("sync.sendNow")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * One refused item: what it is, why it was refused, and the two ways out.
 *
 * Discarding asks twice. It is the one control in the application that throws
 * a recorded figure away with no reversing entry to show for it — so the
 * second tap has a way back beside it, and disarms itself after a while.
 */
export function RefusedRow({
  item,
  onRetry,
  onDiscard,
  testId = "refused-item",
  className,
}: {
  item: RefusedItem;
  onRetry: () => Promise<void>;
  onDiscard: () => Promise<void>;
  testId?: string;
  className?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = useFormatter();
  const { currency } = useFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"retry" | "discard" | null>(null);

  // An armed discard that is left alone disarms itself: a thumb coming back to
  // the screen a minute later must not find a red "confirm" where "discard" was.
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  // What the refusal is about, where it can be put right. A refusal says what is
  // wrong; without the way to the screen that fixes it, "retry" is a guess.
  const fixes: { href: Route; label: string; testId: string }[] = [];
  if (item.reasonKey === "validation.notInService") {
    fixes.push({ href: "/fleet", label: t("today.openFleet"), testId: "fix-open-fleet" });
  }
  if (
    (item.kind === "revenue" ||
      item.kind === "revenue_with_retention" ||
      item.kind === "revenue_with_arrears" ||
      item.kind === "revenue_with_takings_cost") &&
    item.day
  ) {
    fixes.push({
      href: dayHref(item.day),
      label: t("sync.openDay"),
      testId: "fix-open-day",
    });
  }
  // The server names the amount it already holds for that motorcycle and day:
  // the manager decides between the two figures, not between two guesses.
  const recordedAmount =
    item.reasonKey === "validation.revenueAlreadyRecorded" &&
    typeof item.reasonParams?.recordedAmount === "number"
      ? item.reasonParams.recordedAmount
      : null;

  const closePopover = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.closest("details")?.removeAttribute("open");
  };

  const run = async (action: "retry" | "discard", task: () => Promise<void>) => {
    setBusy(action);
    try {
      await task();
    } finally {
      setBusy(null);
      setConfirming(false);
    }
  };

  const label = t(item.labelKey);

  return (
    <li data-testid={testId} className={cn("flex flex-col gap-2 text-xs", className)}>
      <p className="text-ink flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{item.detail ?? label}</span>
        {item.detail ? <span className="text-ink-faint">{label}</span> : null}
        {item.amount !== null ? <Money amount={item.amount} /> : null}
        {item.day ? <span className="text-ink-faint">{formatDay(format, item.day)}</span> : null}
      </p>
      <p className="text-ink-faint" data-testid="rejected-reason">
        {item.reasonKey === MUTATION_REUSED_KEY ? (
          <span className="text-ink font-medium">{t("sync.conflictTitle")} </span>
        ) : null}
        {translateMessage(t, item.reasonKey, item.reasonParams, locale)}
      </p>
      {recordedAmount !== null ? (
        <p className="text-ink" data-testid="already-recorded-amount">
          {t("sync.alreadyRecordedAmount", {
            amount: money.exact(recordedAmount),
          })}
        </p>
      ) : null}
      {fixes.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {fixes.map((fix) => (
            <ButtonLink
              key={fix.href}
              href={fix.href}
              size="sm"
              variant="ghost"
              trailingIcon="chevronRight"
              data-testid={fix.testId}
              onClick={closePopover}
            >
              {fix.label}
            </ButtonLink>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {confirming ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            data-testid="discard-cancel"
            onClick={() => setConfirming(false)}
          >
            {t("common.cancel")}
          </Button>
        ) : null}
        <Button
          variant={confirming ? "danger" : "ghost"}
          size="sm"
          busy={busy === "discard"}
          disabled={busy !== null && busy !== "discard"}
          data-testid="discard-rejected"
          onClick={() => (confirming ? void run("discard", onDiscard) : setConfirming(true))}
        >
          {confirming ? t("common.confirm") : t("sync.discard")}
        </Button>
        {item.retryable && !confirming ? (
          <Button
            variant="secondary"
            size="sm"
            icon="sync"
            busy={busy === "retry"}
            disabled={busy !== null && busy !== "retry"}
            data-testid="retry-rejected"
            onClick={() => void run("retry", onRetry)}
          >
            {t("sync.retry")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

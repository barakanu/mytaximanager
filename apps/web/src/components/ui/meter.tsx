import { cn } from "@/lib/cn";

/**
 * One bar for one share: how far the day is recorded, how much of a debt is
 * repaid, how much of a launch a motorcycle has earned back.
 *
 * Three screens drew this bar three ways — an image, a progress bar, a
 * decoration — and a reader was told a different thing by each. It is a
 * progress bar, named, with its value; the tone says what the share means
 * the way a `Stat`'s tone does.
 */
export type MeterTone = "ink" | "positive" | "warning" | "critical" | "neutral";

/** A share with no verdict in it is drawn in the ink: a bar is read, not pressed. */
const FILL: Record<MeterTone, string> = {
  ink: "bg-ink-muted",
  positive: "bg-positive",
  warning: "bg-warning",
  critical: "bg-critical",
  neutral: "bg-ink-faint",
};

export function Meter({
  value,
  max = 100,
  label,
  tone = "ink",
  size = "md",
  className,
  testId,
}: {
  /** What is done, in the same unit as `max`. Clamped to the bar. */
  value: number;
  max?: number;
  /** Names the bar for a reader; the figure it draws is usually printed beside it. */
  label: string;
  tone?: MeterTone;
  /** `sm` inside a row of text, `md` under a figure. */
  size?: "sm" | "md";
  className?: string;
  testId?: string;
}) {
  const bounded = max > 0 ? Math.max(0, Math.min(max, value)) : 0;
  const share = max > 0 ? (bounded / max) * 100 : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      // Rounded for the ear: a share arrives unrounded (`percentageOf`), and a
      // screen reader would otherwise say "33.333333333333336".
      aria-valuenow={Math.round(bounded * 10) / 10}
      data-testid={testId}
      className={cn(
        "bg-surface-3 w-full overflow-hidden rounded-full",
        size === "sm" ? "h-1" : "h-1.5",
        className,
      )}
    >
      <div
        className={cn("h-full rounded-full transition-[width]", FILL[tone])}
        style={{ width: `${share}%` }}
      />
    </div>
  );
}

import { cn } from "@/lib/cn";
import type { FigureTone } from "@/lib/quality";
import { Percent } from "@/components/domain/money";

const TEXT: Record<FigureTone, string> = {
  default: "text-ink",
  positive: "text-positive",
  warning: "text-warning",
  critical: "text-critical",
};

const FILL: Record<FigureTone, string> = {
  default: "bg-ink-faint",
  positive: "bg-positive",
  warning: "bg-warning",
  critical: "bg-critical",
};

/**
 * A rate in a column of rates: the figure, and a short bar under it that a
 * column of them turns into a chart — the motorcycle that fell short is the
 * short bar, before its figure is read. Past a hundred the bar is full; the
 * figure says by how much.
 */
export function RateCell({ rate, tone }: { rate: number | null; tone: FigureTone }) {
  const share = rate === null ? 0 : Math.max(0, Math.min(100, rate));
  return (
    <span className="inline-flex w-16 flex-col items-end gap-1 align-middle">
      <span className={cn("font-semibold", TEXT[tone])}>
        <Percent value={rate} />
      </span>
      <span aria-hidden className="bg-surface-3 block h-1 w-full overflow-hidden rounded-full">
        <span
          className={cn("block h-full rounded-full", FILL[tone])}
          style={{ width: `${share}%` }}
        />
      </span>
    </span>
  );
}

import type { ReactNode } from "react";
import { Money } from "@/components/domain/money";
import { cn } from "@/lib/cn";

/**
 * A record's amount: the figure its page exists for, drawn the largest.
 *
 * Labelled, because a figure printed alone under a title is only readable by
 * somebody who already knows what the page is for; each kind of record names
 * its own — "Montant reçu" for a contribution, "Prix reçu" for a sale. Where
 * money leaves the operation the figure carries the sign the journal gives
 * it, so a payout's page and its journal line say the same "−50 000".
 *
 * Voided, the figure is struck through and faint like every voided figure.
 * It is then drawn unsigned as well: the sign's colour would keep a cancelled
 * payout reading as money still gone, and a plain negative number keeps its
 * minus without the red.
 */
export function RecordAmount({
  label,
  amount,
  direction = "in",
  voided,
}: {
  label: ReactNode;
  /** In minor units, unsigned: the direction says which way it went. */
  amount: number;
  direction?: "in" | "out";
  voided: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-ink-muted text-sm">{label}</p>
      <p
        className={cn(
          "figure mt-1 text-2xl [overflow-wrap:anywhere]",
          voided ? "text-ink-faint line-through" : "text-ink",
        )}
      >
        <span data-testid="record-amount">
          <Money
            amount={direction === "out" ? -amount : amount}
            signed={direction === "out" && !voided}
          />
        </span>
      </p>
    </div>
  );
}

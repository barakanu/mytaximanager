import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The tinted box a fold opens onto: the form of a correction, a void or a
 * restore, a trail of changes or connections, what waits on this device.
 *
 * Six components drew it by hand, with three radii, three paddings and two
 * surfaces between them, and five more drew a tinted copy of their own. One
 * box, one radius, two paddings (`compact` for a row in a list); `critical`
 * for the fold whose act cannot be undone or the item that was refused,
 * `device` for what this device holds and has not sent, `positive` for a
 * result to take away (a temporary password).
 */

/** A wash, never an edge: the box is told from what is round it by its ground. */
const TONES = {
  quiet: "bg-fill",
  critical: "bg-critical-soft",
  device: "bg-fill",
  positive: "bg-positive-soft",
} as const;

type InsetTone = keyof typeof TONES;

/** The box's surface, for an element drawn by another component (a list row). */
export function insetClass({
  tone = "quiet",
  compact = false,
}: { tone?: InsetTone; compact?: boolean } = {}): string {
  return cn("rounded-control", compact ? "px-3 py-2" : "p-4", TONES[tone]);
}

export function Inset({
  tone = "quiet",
  compact = false,
  as: Tag = "div",
  role,
  id,
  testId,
  className,
  children,
}: {
  tone?: InsetTone;
  /** A row in a list rather than a panel. */
  compact?: boolean;
  /** A list item, a section, or a plain box. */
  as?: "div" | "li" | "section";
  role?: "status";
  /** Where a link from another screen lands. */
  id?: string;
  testId?: string;
  /** Layout inside the box — a column with its gap — never its surface. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      role={role}
      id={id}
      data-testid={testId}
      className={cn(insetClass({ tone, compact }), className)}
    >
      {children}
    </Tag>
  );
}

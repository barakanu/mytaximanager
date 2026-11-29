import Link from "next/link";
import type { Route } from "next";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A row of mutually exclusive choices, each a link.
 *
 * Links rather than buttons because every one of them is a different URL: the
 * period a report answers for, the account a journal is filtered to. That is
 * navigation, it belongs in the address bar where it can be shared, and it
 * works before any JavaScript has arrived.
 *
 * `aria-current="true"` rather than a `radiogroup`: these are destinations, and
 * calling them radio buttons would promise a keyboard behaviour they do not
 * have.
 */

export interface SegmentedOption {
  readonly key: string;
  readonly href: Route;
  readonly label: ReactNode;
  readonly current: boolean;
}

export function Segmented({
  label,
  options,
  size = "md",
  className,
}: {
  /** Names the group for a reader who arrives on one of its links. */
  label: string;
  options: readonly SegmentedOption[];
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex flex-wrap gap-1", className)}>
      {options.map((option) => (
        <Link
          key={option.key}
          href={option.href}
          aria-current={option.current ? "true" : undefined}
          className={cn(
            "rounded-control font-medium transition-colors",
            size === "sm" ? "min-h-8 px-3 py-1 text-xs" : "min-h-9 px-3 py-2 text-sm",
            "pointer-coarse:min-h-11",
            "inline-flex items-center justify-center",
            option.current
              ? "bg-fill-strong text-ink"
              : "text-ink-muted hover:bg-fill hover:text-ink",
          )}
        >
          {option.label}
        </Link>
      ))}
    </div>
  );
}

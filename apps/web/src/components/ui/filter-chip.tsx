import Link from "next/link";
import type { Route } from "next";
import { Icon } from "@/components/ui/icon";

/**
 * A filter in force, as a link that lifts it.
 *
 * One component for every list that can be narrowed — by a category, a
 * motorcycle, a search term — so a filter is shown, and taken off, the same
 * way on every screen. The link is named after what it does ("remove the …
 * filter") rather than after the filter, because the chip's text is the
 * filter's own name and a reader hearing "Carburant" would not know it is a
 * control. 44px under a finger like every other target; compact under a
 * mouse, where it sits in a row of text.
 */
export function FilterChip({
  href,
  label,
  removeLabel,
  testId,
}: {
  href: Route;
  label: string;
  removeLabel: string;
  testId?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={removeLabel}
      data-testid={testId}
      className="bg-fill-strong text-ink hover:bg-fill rounded-control inline-flex min-h-8 items-center gap-2 px-3 text-sm transition-colors pointer-coarse:min-h-11"
    >
      {label}
      <Icon name="close" size="0.95em" />
    </Link>
  );
}

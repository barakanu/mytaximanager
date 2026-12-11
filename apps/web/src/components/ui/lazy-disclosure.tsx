"use client";

import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import type { IconName } from "@/components/ui/icon";
import { DisclosureSummary, type DisclosureTone } from "@/components/ui/disclosure";

/**
 * A `Disclosure` whose contents exist only once it has been opened.
 *
 * For the corrections repeated on every row of a list — a void, a details
 * form, a record's documents. Folded away, each still rendered its whole form,
 * and a table renders every row twice (a table and a card list): sixty expenses
 * came to 1.5 MB of HTML and 243 forms, nearly all of them never opened. Here
 * the row carries a summary line, and the form mounts on the first open and
 * stays mounted, so a half-typed reason survives closing the panel.
 *
 * The cost: the browser's find-in-page does not see inside a panel never
 * opened. That is acceptable for controls; the figures a reader searches for
 * are never inside one.
 */
export function LazyDisclosure({
  summary,
  icon,
  tone = "default",
  children,
  className,
  testId,
}: {
  summary: ReactNode;
  icon?: IconName | undefined;
  tone?: DisclosureTone;
  children: ReactNode;
  className?: string;
  /** Addresses the panel itself, which exists before its contents do. */
  testId?: string | undefined;
}) {
  const [opened, setOpened] = useState(false);

  return (
    <details
      className={cn("group/disclosure", className)}
      data-testid={testId}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <DisclosureSummary summary={summary} icon={icon} tone={tone} />
      <div className="mt-4">{opened ? children : null}</div>
    </details>
  );
}

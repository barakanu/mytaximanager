"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { BadgeTone } from "@/lib/quality";

/**
 * A badge in the header that opens onto what the manager can do about it.
 *
 * The badge stays small — it sits in a header every page carries — but the
 * control around it is 44 pixels square at least, pulled back into the header's
 * height by a negative margin so the header does not grow.
 */
const BADGE_TARGET =
  "inline-flex min-h-11 min-w-11 -my-1.5 cursor-pointer items-center justify-center";

/**
 * The badge's text is announced from a live region the caller keeps mounted
 * (`labelledBy` names it), so the text inside the summary is hidden from a
 * reader who would otherwise hear it twice; the summary is labelled by that
 * region instead. The panel itself is a group named by its title — not a live
 * region, since what is in it is meant to be worked with, not read out as it
 * changes.
 *
 * Closes on Escape, with focus back on the badge, on a tap anywhere else, and
 * when focus walks out of it: a `<details>` left open under a thumb that
 * moved on covers the page, and a panel that trapped Tab was a dialog that
 * never said so.
 *
 * What is inside is rendered only while open. A list that ticks down to the
 * next attempt has no business running in a closed panel on every page.
 */
export function StatusPopover({
  testId,
  tone,
  icon,
  badge,
  labelledBy,
  title,
  children,
}: {
  testId: string;
  tone: BadgeTone;
  icon?: IconName | undefined;
  badge: ReactNode;
  /** The id of the live region carrying the badge's text. */
  labelledBy: string;
  title: string;
  children: ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const element = details.current;
    if (!element) return;
    const close = () => element.removeAttribute("open");
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      element.querySelector("summary")?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) close();
    };
    // Focus going nowhere is not a walk out: "discard" re-renders into
    // "confirm" under the finger, and the control that had focus is gone.
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || element.contains(next)) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    element.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      element.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  return (
    <details
      ref={details}
      className="relative"
      data-testid={testId}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        aria-labelledby={labelledBy}
        className={cn(BADGE_TARGET, "list-none [&::-webkit-details-marker]:hidden")}
      >
        <span aria-hidden>
          <Badge tone={tone} icon={icon}>
            {badge}
          </Badge>
        </span>
      </summary>
      <div
        role="group"
        aria-labelledby={titleId}
        className="rounded-panel bg-surface-1 shadow-raised ring-line animate-pop-in absolute right-0 z-(--z-float) mt-2 w-80 max-w-[calc(100vw-2rem)] p-3 ring-1"
      >
        <p id={titleId} className="text-ink text-xs font-medium">
          {title}
        </p>
        {open ? children : null}
      </div>
    </details>
  );
}

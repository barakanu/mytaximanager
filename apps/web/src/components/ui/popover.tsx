"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "@/components/ui/icon";

/**
 * A panel that drops from a control and goes away when the page is tapped.
 *
 * Built on `details`, so it opens with no JavaScript at all; what the script
 * adds is manners: a tap outside closes it, Escape closes it and gives focus
 * back to the control, and so does Tab leaving the panel — a panel that
 * trapped Tab without being a dialog left a keyboard reader no way out but
 * Escape. Moving to another page closes it because the page is rendered
 * afresh. Without the script the panel simply stays until the control is
 * tapped again, which is worse than nothing only on a phone, and is still
 * usable there.
 *
 * The panel is positioned under its control on a wide screen; on a phone it
 * takes the width of the screen, because a 20-rem panel anchored to a control
 * at the right-hand edge ran off it.
 */
export function Popover({
  summary,
  icon,
  children,
  align = "start",
  className,
  testId,
  defaultOpen = false,
}: {
  summary: ReactNode;
  icon?: IconName | undefined;
  children: ReactNode;
  /** Which edge of the control the panel lines up with, on a wide screen. */
  align?: "start" | "end";
  className?: string;
  testId?: string | undefined;
  /** Open on first paint, once: a range the reader asked for is shown with its form. */
  defaultOpen?: boolean;
}) {
  const root = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const onPointer = (event: PointerEvent) => {
      if (!element.open) return;
      if (event.target instanceof Node && element.contains(event.target)) return;
      element.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (!element.open || event.key !== "Escape") return;
      element.open = false;
      element.querySelector("summary")?.focus();
    };
    // Focus walking out of the panel — Tab past its last control, Shift+Tab
    // before its first — closes it, as a menu does; nothing is trapped. Focus
    // going nowhere (`relatedTarget` null: a control inside re-rendered away
    // under the finger, the window losing focus) is not a walk out.
    const onFocusOut = (event: FocusEvent) => {
      if (!element.open) return;
      const next = event.relatedTarget;
      if (!(next instanceof Node) || element.contains(next)) return;
      element.open = false;
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    element.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      element.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  return (
    <details
      ref={root}
      className={cn("group/popover relative", className)}
      data-testid={testId}
      // Marks a panel that floats over the page, so a test that opens every
      // disclosure on a screen to measure what they hold can leave this one
      // shut: opened, it would cover the controls under it.
      data-popover=""
      {...(defaultOpen ? { open: true } : {})}
    >
      <summary
        className={cn(
          "rounded-control bg-fill text-ink hover:bg-fill-strong inline-flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm font-medium transition-colors select-none",
          "group-open/popover:bg-fill-strong",
        )}
      >
        {icon ? <Icon name={icon} size="1.1em" className="text-ink-faint" /> : null}
        <span className="min-w-0 truncate">{summary}</span>
        <Icon
          name="chevronDown"
          size="1.05em"
          className="text-ink-faint transition-transform duration-200 group-open/popover:rotate-180"
        />
      </summary>
      <div
        className={cn(
          "rounded-panel bg-surface-1 shadow-raised ring-line absolute top-full z-(--z-float) mt-2 w-[min(20rem,calc(100vw-2rem))] p-2 ring-1",
          "animate-pop-in",
          align === "end" ? "right-0" : "left-0",
        )}
      >
        {children}
      </div>
    </details>
  );
}

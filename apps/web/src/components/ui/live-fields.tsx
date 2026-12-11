"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useHydrated } from "@/lib/use-hydrated";

/**
 * The fields of a recording form, held still until the form is live.
 *
 * A page arrives as HTML and its scripts follow; on a slow connection they
 * follow seconds later, and a form on screen could be typed in meanwhile.
 * These forms hold their fields in React state: what was typed into the
 * server's HTML was put back to what React rendered at the first re-render —
 * a date picked on the expense form went back to today as the amount was
 * typed, and the expense was recorded on the wrong day — and a submit pressed
 * that early was the browser's own, sending the fields to the address bar.
 * Nothing refused either, because nothing was wrong with what was sent.
 *
 * So nothing can be typed or pressed before the handlers exist. `inert` is
 * what stops a finger and a keyboard, and it changes nothing on screen: a
 * disabled control is drawn greyed, and every form would flash grey on every
 * load. `aria-disabled` says the same to whatever asks whether the controls
 * can be used yet — a reader's software, and the end-to-end suite, whose
 * every action waits for an enabled control instead of typing too early.
 *
 * A form mounted in the browser — behind a disclosure, after a navigation —
 * is live from its first render and never held.
 *
 * It is the form's layout box: the form's own classes go here.
 */
export function LiveFields({
  className,
  children,
}: {
  className?: string | undefined;
  children: ReactNode;
}) {
  const live = useHydrated();
  return (
    <fieldset
      inert={!live}
      aria-disabled={live ? undefined : true}
      data-testid="live-fields"
      // A fieldset shrinks to its content unless told otherwise.
      className={cn("m-0 min-w-0 border-0 p-0", className)}
    >
      {children}
    </fieldset>
  );
}

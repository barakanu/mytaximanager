import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The primary actions of a form, pinned above the phone's bottom navigation.
 *
 * On a long expense or debt form the Save button used to sit at the end of the
 * card, under the thumb's resting place on the nav bar. This bar is outside
 * the scrolling body, sized for a finger, and clears the bottom nav by the
 * offset `globals.css` names for it (`--above-nav`), which the toast clears too.
 *
 * On a wide screen it is an ordinary row under the fields: sticky only costs
 * something when the bar would otherwise be off-screen.
 */
/**
 * What the form is about to record, read back in one sentence under its
 * fields — "+6 000 FCFA sur Fonds d'entretien" — so an entry that cannot be
 * edited afterwards is seen the right way round before the tap. Announced
 * politely as it changes; the test id names the form it reads back.
 */
export function FormPreview({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <p className="text-ink-muted text-sm tabular-nums" aria-live="polite" data-testid={testId}>
      {children}
    </p>
  );
}

export function FormActions({
  children,
  variant = "sticky",
  className,
  testId = "form-actions",
}: {
  children: ReactNode;
  /**
   * `sticky` for a form that is a page (inside `FormPage`'s card, whose
   * padding the bar pulls out of); `inline` for a form inside a disclosure or
   * a card of its own, where the bar is an ordinary row of actions.
   */
  variant?: "sticky" | "inline";
  className?: string;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      data-variant={variant}
      className={cn(
        "flex flex-wrap items-center gap-3",
        variant === "sticky" && [
          // Opaque, not blurred: a blurred sticky layer is what stutters
          // while a modest phone scrolls a long form under it.
          "border-line bg-surface-1 sticky z-10 border-t px-4 py-3",
          // Sit just above the bottom nav on a phone; ordinary flow on a desk.
          "bottom-[var(--above-nav)] md:static md:bottom-auto md:border-0 md:bg-transparent md:p-0",
          // Pull out of a padded card so the bar spans the form width on mobile.
          "-mx-4 mt-2 -mb-4 sm:-mx-5 sm:-mb-5 md:mx-0 md:mt-0 md:mb-0",
          // While it is pinned, the submit takes the bar's free width: a save
          // a thumb reaches from either hand, not a small box in the bar's
          // left corner.
          "max-md:[&>button[type='submit']]:grow",
        ],
        className,
      )}
    >
      {children}
    </div>
  );
}

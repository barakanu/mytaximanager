"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { trapTab } from "@/components/navigation/focus-trap";

/**
 * A drawer that rises from the bottom of a phone's screen.
 *
 * A modal dialog, and the one place the application traps Tab: while it is
 * open the page behind is under a backdrop, and a keyboard that walked out
 * onto it was focusing links nobody could see. Escape closes it, the backdrop
 * closes it, and focus goes back to the control that opened it, because a
 * sheet that traps a thumb is worse than no sheet. The page behind does not
 * scroll while it is open — and scrolls again if the screen grows past a
 * phone's width with the sheet still open, where the sheet is hidden and the
 * lock used to stay behind.
 *
 * Generalised from the navigation's menu so a second drawer, if one is ever
 * needed, opens and closes the same way; the navigation is its first consumer.
 */
export function Sheet({
  open,
  onClose,
  label,
  header,
  children,
  testId,
}: {
  open: boolean;
  /** Called on Escape, on the backdrop, on the close control: the opener decides what "closed" is. */
  onClose: () => void;
  /** Names the dialog for a reader. */
  label: string;
  /** The row pinned at the top, beside the close control. */
  header?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const t = useTranslations("common");
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  const close = useCallback(() => {
    onClose();
    if (opener.current instanceof HTMLElement) opener.current.focus();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        return;
      }
      if (panel.current) trapTab(event, panel.current);
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Past a phone's width the sheet is not drawn; the page must not stay
    // locked behind a drawer nobody can see.
    const wide = window.matchMedia("(min-width: 48rem)");
    const onWide = () => {
      if (wide.matches) close();
    };
    wide.addEventListener("change", onWide);
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      document.body.style.overflow = previous;
    };
  }, [open, close]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-(--z-sheet) md:hidden" data-testid={testId}>
      {/* Not a button: it has no label worth announcing, and the sheet is
          already dismissible from the keyboard and from its own close
          control. */}
      <div aria-hidden onClick={close} className="animate-fade-in absolute inset-0 bg-black/30" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={cn(
          "absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto",
          "bg-surface-1 shadow-raised rounded-t-panel animate-sheet-in outline-none",
          "pb-[calc(1rem+var(--safe-bottom))]",
        )}
      >
        <div className="bg-surface-1 sticky top-0 z-10 flex items-center justify-between gap-4 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center">{header}</div>
          <button
            type="button"
            onClick={close}
            aria-label={t("close")}
            className="rounded-control text-ink-faint hover:bg-fill hover:text-ink inline-flex size-11 shrink-0 items-center justify-center transition-colors"
          >
            <Icon name="close" size="1.25rem" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { TONE_INK, toneIcon, type ClaimTone } from "@/components/ui/tones";
import { ToastContext } from "@/components/ui/use-toast";

/**
 * Short-lived confirmation above the bottom navigation.
 *
 * The header sync badge remains the source of truth for the queue. A toast
 * only answers the last tap: "kept on this phone" or "accepted", then goes
 * away. It does not replace `QueuedFormNotice` inside the form.
 */

interface ToastMessage {
  readonly tone: ClaimTone;
  readonly text: string;
}

const DISPLAY_MS = 4500;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<ToastMessage | null>(null);

  // A new object on every push, so the same words twice restart the timer.
  const push = useCallback((tone: ClaimTone, text: string) => {
    setCurrent({ tone, text });
  }, []);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setCurrent(null), DISPLAY_MS);
    return () => clearTimeout(timer);
  }, [current]);

  const api = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toast={current} onDismiss={() => setCurrent(null)} />
    </ToastContext.Provider>
  );
}

/**
 * The live region is on the page from the start and only its contents come
 * and go: a screen reader announces what changes inside a region it already
 * knows about, and says nothing of one that appears already filled in.
 */
function ToastViewport({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  const t = useTranslations("common");

  return (
    <div
      role="status"
      aria-live="polite"
      // Named so the stylesheet can lift it while the undo bar holds the
      // same corner: a quick expense saved inside the undo window used to
      // cover the one control that takes a mistaken tap back.
      data-toast-viewport=""
      className={cn(
        "pointer-events-none fixed inset-x-4 z-(--z-toast) mx-auto max-w-md",
        // Above the bottom bar, and above a form's pinned actions, which sit
        // directly on it: the tap this answers was on the Save button, and
        // the answer must not cover it.
        "bottom-[calc(var(--above-nav)+4.5rem)] md:right-8 md:bottom-8 md:left-auto md:mx-0",
      )}
    >
      {toast ? (
        <div
          data-testid="toast"
          data-tone={toast.tone}
          // Solid, over whatever the page shows under it: the tone is the
          // glyph's colour, and the words stay in the text's own ink.
          className="rounded-panel bg-surface-1 text-ink shadow-raised ring-line animate-toast-in pointer-events-auto flex items-start gap-3 px-4 py-3 ring-1"
        >
          <Icon
            name={toneIcon(toast.tone)}
            size="1.25rem"
            className={cn("shrink-0", TONE_INK[toast.tone])}
          />
          <p className="min-w-0 flex-1 text-sm font-medium">{toast.text}</p>
          <button
            type="button"
            className="text-ink-faint hover:text-ink -my-3 -mr-3 inline-flex min-h-11 min-w-11 items-center justify-center transition-colors"
            onClick={onDismiss}
            data-testid="toast-dismiss"
          >
            <Icon name="close" size="1.1em" />
            <span className="sr-only">{t("dismiss")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

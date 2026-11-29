"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { Undoable } from "@/features/today/use-day-entries";

/**
 * The few seconds in which a one-tap entry can be taken back.
 *
 * Above the bottom navigation, where a thumb already is. It announces itself
 * politely: focus has moved on to the next card, and a screen reader user needs
 * to hear that the undo exists without being pulled back to it.
 */
export function UndoBar({
  undoable,
  onUndo,
  onExpire,
}: {
  undoable: Undoable;
  onUndo: () => Promise<void>;
  onExpire: () => void;
}) {
  const t = useTranslations();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(onExpire, Math.max(0, undoable.releasesAt - Date.now()));
    return () => clearTimeout(timer);
  }, [undoable.releasesAt, onExpire]);

  return (
    <div
      role="status"
      data-testid="undo-bar"
      className={cn(
        "rounded-panel bg-surface-1 text-ink shadow-raised ring-line animate-toast-in fixed z-30 ring-1",
        "inset-x-4 bottom-[calc(5rem+var(--safe-bottom))] md:inset-x-auto md:right-8 md:bottom-8",
        "flex items-center justify-between gap-3 py-2 pr-2 pl-4 md:min-w-96",
      )}
    >
      <p className="flex items-center gap-2 text-sm">
        <Icon name="check" size="1.05em" className="text-positive" />
        {t("today.undoRecorded", { number: undoable.number })}
      </p>
      <Button
        variant="ghost"
        icon="undo"
        data-testid="undo-entry"
        busy={busy}
        onClick={() => {
          void (async () => {
            setBusy(true);
            try {
              await onUndo();
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        {t("common.undo")}
      </Button>
    </div>
  );
}

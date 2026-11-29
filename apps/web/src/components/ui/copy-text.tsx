"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/**
 * A button that puts a text on the clipboard, for pasting into a conversation.
 *
 * The clipboard API needs a secure context and a recent browser, and the
 * phone this runs on is neither guaranteed. When the copy fails — or there is
 * no API to try — the text is shown in a read-only field, selected as soon as
 * it is focused, with a line saying what to do: the partner still leaves with
 * the report, one long press later.
 *
 * The confirmation is said as well as shown: the button reads "Copié" for a
 * few seconds, and a live region says so to whoever is being read the page.
 */
export function CopyText({
  text,
  label,
  copiedLabel,
  failedLabel,
  selectAndCopyLabel,
  testId,
  className,
  compact = false,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  /** Said above the field when the clipboard could not be written. */
  failedLabel: string;
  selectAndCopyLabel: string;
  testId?: string | undefined;
  className?: string | undefined;
  /** On a phone, the glyph alone: the label stays the button's name for a reader. */
  compact?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "fallback">("idle");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 3_000);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (state === "fallback") area.current?.focus();
  }, [state]);

  const copy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("fallback");
    }
  };

  return (
    <div className={cn("inline-flex flex-col gap-2 print:hidden", className)} data-state={state}>
      <Button
        variant="secondary"
        icon={state === "copied" ? "check" : "copy"}
        onClick={() => {
          void copy();
        }}
        data-testid={testId}
        data-state={state}
      >
        <span className={compact ? "max-sm:sr-only" : undefined}>
          {state === "copied" ? copiedLabel : label}
        </span>
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === "copied" ? copiedLabel : ""}
      </span>
      {state === "fallback" ? (
        // Bounded in width: the button often sits in a header's action slot,
        // which takes its content's own width, and a paragraph left to
        // decide that width runs off the side of a phone.
        <div
          className="rounded-panel bg-surface-1 shadow-raised ring-line flex w-[min(28rem,calc(100vw-2rem))] max-w-full flex-col gap-2 p-3 ring-1"
          data-testid={testId ? `${testId}-fallback` : undefined}
        >
          <p className="text-warning text-sm">{failedLabel}</p>
          <p className="text-ink-faint text-xs">{selectAndCopyLabel}</p>
          <textarea
            ref={area}
            readOnly
            value={text}
            rows={Math.min(12, Math.max(4, text.split("\n").length + 1))}
            onFocus={(event) => event.currentTarget.select()}
            aria-label={label}
            className="rounded-control bg-surface-0 text-ink ring-line-strong min-h-11 w-full p-3 font-mono text-xs ring-1"
          />
        </div>
      ) : null}
    </div>
  );
}

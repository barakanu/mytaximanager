import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";

/**
 * An explanation, folded behind a small "i".
 *
 * How a figure is computed matters the first time it is read and never again,
 * and a paragraph under every tile doubled the length of every report on a
 * phone. The sentence is still there, one tap away, and a screen reader hears
 * the control's name rather than an unlabelled glyph.
 *
 * Built on `details`, so it opens with no JavaScript, and the browser's own
 * find-in-page opens it when its words are searched for.
 *
 * It is part of the label's text, not a box beside it. The "i" follows the
 * label's last word on its line, and the explanation opens under the label,
 * as wide as the label's own block: the tile, the card, the section. As a box
 * beside the label it opened beside it too, in whatever the row had left: on
 * a phone tile the label was squeezed to nothing and the explanation was
 * printed over it. So the caller's label is a block of inline content — a
 * `span`, a link, a heading drawn `inline` — with this after it, and never a
 * flex row.
 *
 * Closed, the control is one box in that line (`inline-block`), which lets a
 * caller balance the label's lines: a label that fills its line then takes
 * its last word down with the "i" rather than leaving the glyph alone on the
 * next. Open, it is `inline`, because that is what lets the explanation — a
 * block inside it — take the whole width under the line.
 *
 * The summary is drawn small and hit large: 44 pixels under a finger, with
 * the margin taken back on every side, so the line it sits on is as tall and
 * as long as the label's words with a sixteen-pixel icon after them. Taken
 * back above and below only, the box still took 44 pixels of a phone tile's
 * 156: "Théorique ajusté" broke onto two lines beside an empty half, and its
 * figure sat lower than the one next to it.
 *
 * A `details` is flow content: it may not sit inside a paragraph or a
 * heading. The browser closes a `<p>` the moment it meets one, the tree it
 * builds no longer matches the one the server rendered, and React rebuilds
 * the page on the phone after painting it — which is what every report did
 * until the labels around this control became `div`s. The body is a span for
 * the same reason: a paragraph inside a paragraph is closed early too. Callers
 * put this after a label or a heading, never inside it.
 *
 * No `"use client"`: `useTranslations` works in a Server Component.
 */
export function HelpTip({
  children,
  className,
  testId,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const t = useTranslations("common");
  return (
    <details
      className={cn("group/help ml-1 inline-block align-middle open:inline", className)}
      data-testid={testId}
    >
      <summary
        aria-label={t("explain")}
        className={cn(
          "text-ink-faint hover:text-ink flex cursor-pointer items-center justify-center rounded-full",
          "group-open/help:text-ink group-open/help:inline-flex group-open/help:align-middle",
          "-my-1 size-6 pointer-coarse:-mx-2.5 pointer-coarse:-my-3.5 pointer-coarse:size-11",
        )}
      >
        <Icon name="info" size="1rem" />
      </summary>
      {/* Wrapped as prose, whatever its label does: a balanced label's
          setting is inherited, and balanced prose is a ragged column. */}
      <span className="text-ink-muted mt-2 block max-w-prose text-sm font-normal text-wrap">
        {children}
      </span>
    </details>
  );
}

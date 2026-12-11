import type { ComponentProps } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

/**
 * A link that reads as text, and the only place that look is set.
 *
 * It gives back the two things a phone takes away. There is no hover on a
 * phone, so a link says it is one at rest: among words it is underlined, and
 * on a line of its own it is set in the text's ink at the weight of a control,
 * which is what its place already says. No colour: the accent is the primary
 * action's alone, and a screen of links in it had a dozen things asking to be
 * pressed first. And a finger is not a cursor: a link is 44px tall under a
 * coarse pointer, and always when it has a line to itself
 * (`e2e/touch-targets.spec.ts` measures it).
 *
 * The underline at rest is what tells a link among text from its sentence —
 * the paper alerts name each motorcycle as a link inside a red sentence, and
 * a second cue besides colour is what WCAG 1.4.1 asks for there.
 */

type Tone = "plain" | "quiet";

const TONES: Record<Tone, string> = {
  // The text's own ink, a step heavier; on its own line the underline waits
  // for a pointer, among words it is there from the start (see `IN_TEXT`).
  plain: "text-ink font-medium underline-offset-4 decoration-line-strong hover:underline",
  // In a row that is muted, faint or struck through, the link keeps the row's
  // ink and weight, so the underline is there from the start.
  quiet: cn(
    "underline decoration-line-strong underline-offset-4",
    "hover:text-ink hover:decoration-current",
  ),
};

/** On a line of its own: a full touch target whatever the pointer, like a button. */
const STANDALONE = "inline-flex min-h-11 items-center gap-2 self-start text-sm";

/** Among text or other links: underlined at rest, compact under a mouse, 44px under a finger. */
const IN_TEXT =
  "underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

/**
 * The look, for an anchor that cannot be a `Link`: a download the browser
 * saves, which the router must not try to render.
 */
export function textLinkClass({
  tone = "plain",
  standalone = false,
}: { tone?: Tone | undefined; standalone?: boolean | undefined } = {}): string {
  return cn(TONES[tone], standalone ? STANDALONE : IN_TEXT);
}

export interface TextLinkProps extends ComponentProps<typeof Link> {
  tone?: Tone | undefined;
  /** The link has a line to itself, rather than sitting in a sentence or a row. */
  standalone?: boolean | undefined;
}

export function TextLink({ tone, standalone, className, ...props }: TextLinkProps) {
  return <Link className={cn(textLinkClass({ tone, standalone }), className)} {...props} />;
}

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "@/components/ui/icon";

/**
 * Something folded away until it is wanted.
 *
 * Built on `details`/`summary` rather than on state and a click handler, which
 * buys three things this application actually needs: it opens with no
 * JavaScript, the browser's own find-in-page opens it, and a keyboard reaches
 * it without any code here.
 *
 * Almost every record form on the management screens lives inside one. Left
 * expanded they pushed the thing the screen exists to show — the fleet, the
 * journal, the list of debts — below the fold, and a form nobody is filling in
 * is furniture.
 */
export function Disclosure({
  summary,
  icon,
  tone = "default",
  defaultOpen = false,
  testId,
  children,
  className,
}: {
  summary: ReactNode;
  icon?: IconName | undefined;
  /** `quiet` for a correction sitting inside a row; `default` for an action. */
  tone?: DisclosureTone;
  defaultOpen?: boolean;
  testId?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details
      {...(testId ? { "data-testid": testId } : {})}
      // Uncontrolled when closed (`open` omitted). When the screen wants the
      // panel open on first paint (empty list), pass `open` once — a reload
      // after the first save closes it again via `defaultOpen={false}`.
      {...(defaultOpen ? { open: true } : {})}
      className={cn("group/disclosure", className)}
    >
      <DisclosureSummary summary={summary} icon={icon} tone={tone} />
      <div className="mt-4">{children}</div>
    </details>
  );
}

export type DisclosureTone = "default" | "quiet" | "danger";

/** The summary line, shared with `LazyDisclosure` so the two cannot look different. */
export function DisclosureSummary({
  summary,
  icon,
  tone = "default",
}: {
  summary: ReactNode;
  icon?: IconName | undefined;
  tone?: DisclosureTone;
}) {
  return (
    <summary
      className={cn(
        "rounded-control inline-flex cursor-pointer items-center gap-2 font-medium",
        "transition-colors select-none",
        tone === "default" && "bg-fill text-ink hover:bg-fill-strong min-h-11 px-4 text-base",
        // A quiet summary is still something a thumb aims at: 44px tall once
        // the pointer is a finger, compact under a mouse.
        tone === "quiet" &&
          "text-ink-muted hover:text-ink min-h-9 px-1 text-sm pointer-coarse:min-h-11",
        // Quiet at rest, unmistakable on approach: opening the panel is not
        // itself destructive — the button inside it is, and that one is red.
        tone === "danger" &&
          "text-ink-muted hover:text-critical min-h-9 px-1 text-sm pointer-coarse:min-h-11",
      )}
    >
      {icon ? <Icon name={icon} size="1.1em" /> : null}
      <span>{summary}</span>
      <Icon
        name="chevronDown"
        size="1.05em"
        className="transition-transform duration-200 group-open/disclosure:rotate-180"
      />
    </summary>
  );
}

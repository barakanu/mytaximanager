import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "@/components/ui/icon";
import { SOFT_SURFACE } from "@/components/ui/tones";
import type { BadgeTone } from "@/lib/quality";

/**
 * A short state, attached to the thing it describes.
 *
 * A tone is a claim about a state, not a decoration: `critical` means somebody
 * has to do something. The optional icon exists so the claim survives being
 * read in the sun, or by someone who does not separate red from green.
 */
export function Badge({
  tone = "neutral",
  icon,
  children,
  className,
  testId,
  "data-status": status,
}: {
  tone?: BadgeTone;
  icon?: IconName | undefined;
  children: ReactNode;
  className?: string;
  testId?: string | undefined;
  /** The state beside its wording, for a test that asserts the claim and not the sentence. */
  "data-status"?: string;
}) {
  return (
    <span
      data-testid={testId}
      data-status={status}
      className={cn(
        // A small tag on a wash of its tone, with no edge: squarer than a
        // pill, because it is a state written on the record, not a button.
        "rounded-tag inline-flex h-5 items-center gap-1 px-2 text-xs font-medium",
        "whitespace-nowrap",
        SOFT_SURFACE[tone],
        className,
      )}
    >
      {icon ? <Icon name={icon} size="0.95em" /> : null}
      {children}
    </span>
  );
}

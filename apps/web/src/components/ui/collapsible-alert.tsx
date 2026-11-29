import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { SOFT_SURFACE } from "@/components/ui/tones";

/**
 * A notice that starts folded to one line.
 *
 * Papers matter, but six motorcycle names in a critical banner must not push
 * "Encaisser" below the fold on the day's screen. One summary line stays
 * visible; the detail opens under a 44 px control.
 *
 * Built on `details`, so it opens before the client bundle has arrived — on
 * the screen a manager reaches first, with no network, that is not a detail —
 * and needs no state. The "Détail / Réduire" word is drawn from the open
 * state by CSS for the same reason. Overview screens pass `defaultOpen`
 * when the alert is the answer the page is opened for.
 *
 * No `"use client"`.
 */
export function CollapsibleAlert({
  tone = "critical",
  summary,
  children,
  defaultOpen = false,
  testId,
}: {
  tone?: "critical" | "warning" | "info";
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  testId?: string;
}) {
  const t = useTranslations("common");

  return (
    <details
      data-testid={testId}
      {...(defaultOpen ? { open: true } : {})}
      className={cn("group/alert rounded-control text-sm", SOFT_SURFACE[tone])}
    >
      <summary
        data-testid={testId ? `${testId}-toggle` : undefined}
        className="flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left select-none"
      >
        <Icon name="alert" size="1.25rem" className="shrink-0" />
        <span className="min-w-0 flex-1 font-medium">{summary}</span>
        {/* Full ink, not faded: this is the control that opens the detail,
            and a faded word was the one thing on the banner under 4.5:1. */}
        <span className="text-xs font-medium">
          <span className="group-open/alert:hidden">{t("expand")}</span>
          <span className="hidden group-open/alert:inline">{t("collapse")}</span>
        </span>
        <Icon
          name="chevronDown"
          size="1.1em"
          className="shrink-0 transition-transform duration-200 group-open/alert:rotate-180"
        />
      </summary>
      <div className="px-4 pb-3">{children}</div>
    </details>
  );
}

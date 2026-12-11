import type { ReactNode } from "react";
import type { Route } from "next";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "@/components/ui/icon";

/**
 * The list a `Popover` drops: one row per choice, each a link.
 *
 * The motorcycle filter and the period picker each wrote this list out — the
 * same row, the same 160-character class string, the same check on the
 * current line — and the export menu drew a third look for the same thing.
 * One list: a row 44 pixels tall, the current choice marked in words for a
 * reader (`aria-current`) and with a check for the eye.
 *
 * A row that downloads a file is a plain anchor with `download`: the browser
 * saves it, and the router must not try to render it.
 */

type MenuOption = {
  readonly key: string;
  readonly label: ReactNode;
  /** The choice the screen is showing now. */
  readonly current?: boolean;
  readonly icon?: IconName | undefined;
  readonly testId?: string | undefined;
} & (
  | { readonly href: Route; readonly download?: false }
  /** A file to save rather than a screen to open: any address the browser can fetch. */
  | { readonly href: string; readonly download: true }
);

const ROW = "rounded-control flex min-h-11 items-center justify-between gap-3 px-3 text-sm";

export function PopoverMenu({
  label,
  options,
}: {
  /** Names the list for a reader. */
  label: string;
  options: readonly MenuOption[];
}) {
  return (
    <ul role="list" aria-label={label} className="flex flex-col gap-1">
      {options.map((option) => {
        const className = cn(
          ROW,
          option.current
            ? "bg-fill-strong text-ink font-medium"
            : "text-ink-muted hover:bg-fill hover:text-ink",
        );
        const body = (
          <>
            <span className="flex min-w-0 items-center gap-3">
              {option.icon ? (
                <Icon name={option.icon} size="1.05em" className="text-ink-faint" />
              ) : null}
              {option.label}
            </span>
            {option.current ? <Icon name="check" size="1em" /> : null}
          </>
        );
        return (
          <li key={option.key}>
            {option.download ? (
              <a href={option.href} download className={className} data-testid={option.testId}>
                {body}
              </a>
            ) : (
              <Link
                href={option.href}
                aria-current={option.current ? "true" : undefined}
                className={className}
                data-testid={option.testId}
              >
                {body}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

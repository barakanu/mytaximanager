"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

/**
 * The shell's line naming the next step the books still require, kept off
 * the two pages that already say it: the checklist, which lists every step,
 * and the page the line leads to, whose form is that step. On those it was
 * the page's own title said a second time above it.
 */
export function SetupNextNotice({
  line,
  href,
  doLabel,
}: {
  readonly line: string;
  readonly href: Route;
  readonly doLabel: string;
}) {
  const pathname = usePathname();
  const target = href.split("?")[0];
  if (pathname === "/settings/setup" || pathname === target) return null;
  return (
    <Notice tone="info" testId="setup-next" className="mb-4">
      <span className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <span>{line}</span>
        <TextLink href={href}>{doLabel}</TextLink>
      </span>
    </Notice>
  );
}

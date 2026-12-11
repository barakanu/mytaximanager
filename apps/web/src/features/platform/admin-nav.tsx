"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { CURRENT_TAB, OTHER_TAB } from "@/components/navigation/marks";

type NavKey =
  | "navOverview"
  | "navFleets"
  | "navPayments"
  | "navAccounts"
  | "navSecurity"
  | "navFeedback"
  | "navProfile"
  | "navPlatform";

const LINKS: readonly { href: Route; key: NavKey }[] = [
  { href: "/admin", key: "navOverview" },
  { href: "/admin/fleets", key: "navFleets" },
  { href: "/admin/payments", key: "navPayments" },
  { href: "/admin/accounts", key: "navAccounts" },
  { href: "/admin/security", key: "navSecurity" },
  { href: "/admin/feedback", key: "navFeedback" },
  { href: "/admin/profile", key: "navProfile" },
  { href: "/admin/platform", key: "navPlatform" },
];

/**
 * The console's screens, the current one marked. One row: on a phone it
 * scrolls sideways and its far edge fades, as a place's title row does;
 * wrapped, eight screens took three lines above every page of the console.
 */
export function AdminNav() {
  const t = useTranslations("admin");
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("title")}
      className="-mx-4 flex [scrollbar-width:none] gap-1 overflow-x-auto [mask-image:linear-gradient(to_left,transparent,black_2rem)] px-4 md:mx-0 md:flex-wrap md:overflow-visible md:[mask-image:none] md:px-0 [&::-webkit-scrollbar]:hidden"
    >
      {LINKS.map(({ href, key }) => {
        const current =
          href === "/admin"
            ? pathname === href
            : pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "rounded-control inline-flex min-h-11 shrink-0 items-center px-3 text-sm whitespace-nowrap",
              current ? cn(CURRENT_TAB, "bg-fill") : OTHER_TAB,
            )}
          >
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}

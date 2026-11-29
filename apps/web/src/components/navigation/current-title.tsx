"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type Role, businessDayOrNull } from "@mtm/domain";
import { currentLabelKey } from "@/components/navigation/destinations";
import { formatDay } from "@/lib/day";

/**
 * The name of the screen, in the phone's header.
 *
 * A phone has no room for the rail that says where you are, and the page's own
 * `h1` scrolls away. Derived from the path rather than passed down, so no page
 * has to remember to declare its own name twice.
 *
 * It is the name the page has just said in its own title, so it waits for
 * that title to leave: `globals.css` draws `.bar-title` once the page has
 * moved, where the browser can tie a drawing to the scroll.
 *
 * The day's screen is the one whose name is not its place in the menu: opened
 * on another day it is that day, and "Aujourd'hui" over the takings of a
 * Wednesday three weeks back was the wrong day in the bar. It reads the day
 * from the address, as the page does, and writes its date.
 */
export function CurrentTitle({ role }: { role: Role }) {
  const t = useTranslations("nav");
  const app = useTranslations("app");
  const format = useFormatter();
  const pathname = usePathname();
  const params = useSearchParams();
  const key = currentLabelKey(role, pathname);
  const day = pathname === "/today" ? businessDayOrNull(params.get("day")) : null;

  return (
    <p className="bar-title text-ink truncate text-base font-semibold">
      {day ? formatDay(format, day, "dayShortWeekday") : key ? t(key) : app("name")}
    </p>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { type BusinessDay, todayIn } from "@mtm/domain";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * The day an entry screen records for.
 *
 * Usually the day the server rendered. Two things make them differ: the page
 * the service worker kept for a start with no network, opened a day or more
 * later; and a page left open past midnight. Either way the entries typed now
 * belong to today in the fleet's calendar — the one the server will judge them
 * by — not to a day that is over.
 *
 * Only a page rendered as "today" follows the clock. A day chosen on purpose
 * (`?day=`) stays that day.
 */
export function useEntryDay(
  serverDay: BusinessDay,
  renderedAsToday: boolean,
): { readonly day: BusinessDay; readonly snapshot: boolean } {
  const router = useRouter();
  // The fleet's zone, as the server read it for this page.
  const { timeZone } = useFleetTerms();
  const [day, setDay] = useState(serverDay);

  useEffect(() => {
    setDay(serverDay);
    if (!renderedAsToday) return;

    const check = () => {
      const current = todayIn({ timeZone }, new Date());
      if (current <= serverDay) return;
      setDay(current);
      // With a connection, the server renders the new day properly; until it
      // does, the page records for today from what it already knows.
      if (navigator.onLine) router.refresh();
    };

    check();
    const timer = setInterval(check, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [serverDay, renderedAsToday, router, timeZone]);

  return { day, snapshot: day !== serverDay };
}

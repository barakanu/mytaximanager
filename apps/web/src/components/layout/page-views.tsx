"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { viewQuery } from "@/lib/search-params";

/**
 * Counts a screen as viewed when somebody arrives on it.
 *
 * An effect runs only in a browser that shows the page — on the first load and
 * on every navigation after it — and never for a `<Link>` prefetch, which
 * renders a page on the server without anybody looking at it. That is what
 * the four pages that counted themselves while rendering got wrong.
 *
 * Sent with `keepalive`, so a view counted just before the tab closes still
 * leaves, and nothing waits for the answer: telemetry never holds up a screen,
 * and a view lost to a dead network is not worth a retry or a queue. The same
 * arrival is what the trail records, fiche and all.
 *
 * Other dates or another account on the same screen is a new view for the
 * trail — what was looked at changed — but not a new arrival: it is sent as
 * the same screen, and the product count leaves it out.
 */
export function PageViews(): null {
  const path = usePathname();
  // Dates and the ledger account only: a search term stays off the trail.
  const query = viewQuery(useSearchParams());
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    const sameScreen = lastPath.current === path;
    lastPath.current = path;
    fetch("/api/page-view", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path,
        ...(query ? { query } : {}),
        ...(sameScreen ? { sameScreen } : {}),
      }),
    }).catch(() => undefined);
  }, [path, query]);

  return null;
}

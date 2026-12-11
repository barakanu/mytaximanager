"use client";

import { useEffect } from "react";
import { keepDayPages } from "@/lib/offline/kept-pages";

/**
 * Tells the service worker which missed days to keep for a start with no
 * network: the ones the catch-up list links to. Without them, each of those
 * links opened the offline page in the yard, which is where days get caught up.
 */
export function KeepCatchUpDays({ days }: { days: readonly string[] }) {
  const key = days.join(",");
  useEffect(() => {
    keepDayPages(key === "" ? [] : key.split(","));
  }, [key]);
  return null;
}

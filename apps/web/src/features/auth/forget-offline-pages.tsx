"use client";

import { useEffect } from "react";
import { forgetKeptPages } from "@/lib/offline/kept-pages";

/**
 * Asks the service worker to forget the day's page it kept.
 *
 * Whoever reaches the sign-in screen holds no session: signed out, lapsed, or
 * somebody else with the phone. A copy of the previous person's day — their
 * motorcycles, their drivers — must not open for them with no network.
 */
export function ForgetOfflinePages() {
  useEffect(() => {
    forgetKeptPages();
  }, []);
  return null;
}

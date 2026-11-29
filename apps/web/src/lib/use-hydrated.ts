"use client";

import { useSyncExternalStore } from "react";

/** Nothing to listen to: the answer changes once, when React takes the page over. */
const never = () => () => undefined;

/**
 * Whether React has taken this part of the page over.
 *
 * False in the HTML the server sends and while React hydrates it; true from
 * the render that follows, and at once for anything mounted in the browser.
 * For what must not be touched before its handlers exist (`LiveFields`).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}

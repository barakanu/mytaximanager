"use client";

import type { ConnectionState, Connectivity } from "@mtm/domain/offline/connectivity";

export type { Connectivity };

/**
 * Whether this device can reach the application, as far as anyone knows.
 *
 * Two facts, from two sources. The browser says whether there is a network at
 * all (`navigator.onLine`). Only a request says whether that network leads
 * here: a captive portal, a dead resolver, a connection that accepts a request
 * and drops it all leave the browser saying yes while nothing arrives. So every
 * send — a drain, a form's own request — reports what it found, and whoever
 * asks reads the last report.
 *
 * One store for the whole tab, rather than state inside the sync badge: a form
 * choosing between "will send when the network returns" and "sending now" must
 * read the same answer the badge shows, or the two contradict each other on
 * one screen. A store first — the queue reports to it and reads it outside
 * React — and a hook second, in `use-connectivity.ts`.
 */

/** What the server render assumes, having no network of its own to ask. */
export const ASSUMED_CONNECTIVITY: Connectivity = { connection: "online", reachable: true };

let reachable = true;
let snapshot: Connectivity = ASSUMED_CONNECTIVITY;
const listeners = new Set<() => void>();

function connection(): ConnectionState {
  return typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "online";
}

/**
 * The current state, as one object that changes identity only when a fact does:
 * `useSyncExternalStore` renders again on every new snapshot it is handed.
 */
export function readConnectivity(): Connectivity {
  const now = connection();
  if (snapshot.connection !== now || snapshot.reachable !== reachable) {
    snapshot = { connection: now, reachable };
  }
  return snapshot;
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Called by whatever just sent a request, with whether the application answered. */
export function reportReachability(value: boolean): void {
  if (reachable === value) return;
  reachable = value;
  notify();
}

/**
 * A network that has just come back is presumed to lead here until a request
 * says otherwise. The last verdict was about the network that went away — an
 * entry typed with no signal reported it unreachable, truthfully — and
 * carrying it over would show "server unreachable" for the moment between
 * the reconnection and the first answer, on every reconnection.
 */
function cameOnline(): void {
  reachable = true;
  notify();
}

/** Listens for a change of either fact; answers how to stop. */
export function subscribeToConnectivity(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("online", cameOnline);
    window.addEventListener("offline", notify);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("online", cameOnline);
      window.removeEventListener("offline", notify);
    }
  };
}

/** Back to a fresh tab's assumption; for tests, which share one module. */
export function resetConnectivityForTests(): void {
  reachable = true;
  snapshot = ASSUMED_CONNECTIVITY;
}

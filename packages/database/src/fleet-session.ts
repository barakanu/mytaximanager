import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Which fleet the current async work is for — written into `app.fleet_id` at
 * the start of every database transaction so row-level security can see it.
 *
 * Set for a request or a test with `runWithFleet` / `enterFleet`, never left
 * unset when serving a fleet's books.
 *
 * The AsyncLocalStorage instance and an optional resolver live on `globalThis`
 * so Next.js (and any bundler that evaluates this module twice in one process)
 * still shares one store. Two copies of this file would otherwise each hold
 * their own ALS: `enterFleet` in the web graph would not stamp the pool that
 * Prisma opened from the services graph.
 *
 * A resolver may also be installed (the web app's React `cache` slot) so a
 * fleet bound once for the HTTP request is still visible when Next.js runs
 * sibling Server Components in async contexts that never saw `enterWith`.
 */

type FleetIdResolver = () => string | undefined;

const globalForFleet = globalThis as typeof globalThis & {
  __mtmFleetAls?: AsyncLocalStorage<string>;
  __mtmFleetResolver?: FleetIdResolver;
};

function storage(): AsyncLocalStorage<string> {
  return (globalForFleet.__mtmFleetAls ??= new AsyncLocalStorage<string>());
}

/**
 * Extra place to read the active fleet when AsyncLocalStorage was not entered
 * in this async chain. The web app installs a request-scoped resolver; the
 * worker and the suites leave this unset and rely on ALS alone.
 */
export function setFleetIdResolver(resolver: FleetIdResolver | undefined): void {
  if (resolver) globalForFleet.__mtmFleetResolver = resolver;
  else delete globalForFleet.__mtmFleetResolver;
}

/** Runs `work` with `id` as the active fleet for every nested await. */
export function runWithFleet<T>(id: string, work: () => T): T {
  return storage().run(id, work);
}

/**
 * Sets the active fleet for the rest of this async chain (a test's `beforeEach`,
 * a request that already opened its session). Prefer `runWithFleet` when the
 * boundary is a function you control.
 */
export function enterFleet(id: string): void {
  storage().enterWith(id);
}

/**
 * Clears the active fleet for the rest of this async chain.
 *
 * Used by platform worker jobs after a per-fleet job left a sticky context,
 * so ephemera purges and scheduler state loads are not scoped to the last
 * fleet. Empty string is the sentinel: `currentFleetId` treats it as unset,
 * and the pool stamps `app.fleet_id` to empty on the next checkout.
 */
export function clearFleet(): void {
  storage().enterWith("");
}

/**
 * The fleet the current work is for, if one was set.
 *
 * When only the request resolver knows the fleet (a sibling Server Component
 * that never called `enterFleet`), that id is entered into this async chain
 * so the pool checkout and nested awaits see it too.
 */
export function currentFleetId(): string | undefined {
  const fromAls = storage().getStore();
  if (fromAls !== undefined) return fromAls === "" ? undefined : fromAls;
  const fromResolver = globalForFleet.__mtmFleetResolver?.();
  if (fromResolver !== undefined) {
    storage().enterWith(fromResolver);
    return fromResolver;
  }
  return undefined;
}

/** True when this chain explicitly cleared the fleet (not merely never set). */
export function fleetContextCleared(): boolean {
  return storage().getStore() === "";
}

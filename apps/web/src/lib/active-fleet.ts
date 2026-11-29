import "server-only";

// The store Next.js keeps for `cookies()` and `headers()`: one per request, in
// every component, action and route handler that serves it, and in no other.
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import {
  clearFleet,
  enterActor,
  enterFleet,
  setActorIdResolver,
  setFleetIdResolver,
} from "@mtm/services/fleet-binding";

/**
 * The fleet (and person) this HTTP request is serving.
 *
 * Kept against the request itself, in a map keyed by Next.js's own request
 * store, and read by the database client whenever no fleet was entered on
 * the code's own chain (`setFleetIdResolver`).
 *
 * Two earlier carriers lost it. `AsyncLocalStorage.enterWith`, called where
 * the session is read — inside an awaited helper such as `requireUser` —
 * never reaches the page or action that awaited it, nor the components
 * beside it. React's `cache`, the fallback, kept nothing in the standalone
 * server. Server actions then ran with no fleet, and components read with
 * whatever the pooled connection still held: another request's fleet, until
 * every checkout reset it.
 *
 * The map lives on `globalThis`: Next.js may evaluate this module twice in one
 * process, and two copies would bind in one graph and resolve in the other.
 */

type RequestTenant = { fleetId?: string; actorId?: string };

const globalForTenant = globalThis as typeof globalThis & {
  __mtmRequestTenants?: WeakMap<object, RequestTenant>;
  __mtmRequestTenantResolversInstalled?: true;
};

/** The tenant kept for the request this code serves, if it serves one. */
function requestTenant(): RequestTenant | undefined {
  const request = workUnitAsyncStorage.getStore();
  if (!request) return undefined;
  const tenants = (globalForTenant.__mtmRequestTenants ??= new WeakMap());
  let tenant = tenants.get(request);
  if (!tenant) {
    tenant = {};
    tenants.set(request, tenant);
  }
  return tenant;
}

if (!globalForTenant.__mtmRequestTenantResolversInstalled) {
  globalForTenant.__mtmRequestTenantResolversInstalled = true;
  setFleetIdResolver(() => requestTenant()?.fleetId);
  setActorIdResolver(() => requestTenant()?.actorId);
}

/**
 * Binds this request to `fleetId` for every query it makes from here on.
 *
 * Nobody signed in binds no fleet at all: under row-level security such a
 * request reads no fleet's rows, and the pages it serves format with the
 * compiled defaults (`operatingTermsForDisplay`, `fleetSettingsForDisplay`).
 * The first fleet of a database is somebody's books like any other — a
 * visitor's request bound to it would have read them.
 */
export function bindRequestFleet(fleetId: string | null | undefined): void {
  const tenant = requestTenant();
  if (fleetId) {
    if (tenant) tenant.fleetId = fleetId;
    enterFleet(fleetId);
  } else {
    if (tenant) delete tenant.fleetId;
    clearFleet();
  }
}

/** Binds the signed-in person so memberships of every fleet they hold stay visible. */
export function bindRequestActor(userId: string | null | undefined): void {
  const tenant = requestTenant();
  if (userId) {
    if (tenant) tenant.actorId = userId;
    enterActor(userId);
  } else if (tenant) {
    delete tenant.actorId;
  }
}

import { ADDRESS_MAX, bounded, USER_AGENT_MAX } from "../identity/bounded";

/**
 * Where an act came from: the address the edge vouched for, and the device.
 *
 * Asked by `recordAuditEvent` at the moment of the write, of whatever serves
 * the request now running, so a writer does not have to be handed the address
 * it was called from. The application that serves requests names that source
 * once (`provideAuditOrigin`); a job, a script, or a write outside any request
 * finds none, and the row says so by leaving the columns null.
 *
 * Asked at the write rather than entered at the door. The request's own async
 * context belongs to the framework, and a value entered from inside a helper
 * the door awaits — `AsyncLocalStorage.enterWith` after an `await` — does not
 * reach the code that awaited it: every row came out without an address.
 *
 * The address is already the one the edge vouched for. Both are cut to the
 * length a connection keeps.
 */

export interface AuditOrigin {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/** The origin of the request now running, or null when there is none. */
export type AuditOriginSource = () => AuditOrigin | null | Promise<AuditOrigin | null>;

let source: AuditOriginSource | null = null;

/** Names where the origin of a request is read; null forgets it. */
export function provideAuditOrigin(next: AuditOriginSource | null): void {
  source = next;
}

/** The origin of the request now running, bounded, if a source knows one. */
export async function currentAuditOrigin(): Promise<AuditOrigin | null> {
  if (!source) return null;
  const origin = await source();
  if (!origin) return null;
  return {
    ipAddress: bounded(origin.ipAddress, ADDRESS_MAX),
    userAgent: bounded(origin.userAgent, USER_AGENT_MAX),
  };
}

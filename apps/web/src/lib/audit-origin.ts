import "server-only";

import { headers } from "next/headers";
import { type AuditOrigin, provideAuditOrigin } from "@mtm/services/audit-origin";
import { clientAddressOf } from "@/lib/client-address";

/**
 * The address and the device of the request now running, for every act it
 * records.
 *
 * Read when a row is written, from the framework's own request store, which
 * follows the request into every await — a page, a form, a route, a sign-in
 * alike. Nothing is entered at the door: a value entered inside a helper the
 * door awaits never reaches the code that awaited it.
 *
 * Imported for this effect by `@/lib/session`, which every door goes through.
 */
async function requestOrigin(): Promise<AuditOrigin | null> {
  // A job, a test, or anything outside a request has no headers. The columns
  // stay null, which is what a row written with no request already says.
  let requestHeaders: Headers;
  try {
    requestHeaders = await headers();
  } catch {
    return null;
  }
  return {
    ipAddress: clientAddressOf(requestHeaders),
    userAgent: requestHeaders.get("user-agent"),
  };
}

provideAuditOrigin(requestOrigin);

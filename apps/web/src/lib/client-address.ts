import "server-only";

import { clientAddressFrom } from "@mtm/services/environment";

/**
 * The address a request came from, as far as this deployment's proxies vouch
 * for it — or `null`, in which case only the per-identity throttle applies.
 *
 * The rule (count `TRUSTED_PROXY_HOPS` entries from the right of
 * `X-Forwarded-For`) is in `@mtm/platform/security`, where a test can reach it, and the
 * services read it against the environment. This is only where the request
 * meets it.
 */
export function clientAddressOf(requestHeaders: Headers): string | null {
  return clientAddressFrom(requestHeaders.get("x-forwarded-for"));
}

/**
 * The client address a request came from, for throttling.
 *
 * Behind a reverse proxy the socket's peer is the proxy, so the only record of
 * the client is `X-Forwarded-For` — a header anyone can send. Each proxy that
 * handles the request appends the address it received it from, so the entries
 * on the right were written by proxies this deployment runs and the entries on
 * the left by whoever sent the request. Only the right-hand ones can be
 * believed.
 *
 * Reading the leftmost entry, as this application once did, trusts the part the
 * client wrote: nginx's `proxy_add_x_forwarded_for` keeps a forged header and
 * appends to it, so an attacker could name a new address on every request and
 * each would get a throttle window of its own.
 *
 * `TRUSTED_PROXY_HOPS` says how many proxies stand in front of the application.
 * The client is the entry that many places from the right: the address the
 * outermost trusted proxy saw. The default, one, is the edge
 * `docker-compose.yml` is routed through: a Traefik that drops the header a
 * stranger sent and writes its own (the operator's edge rehearsal forges one to make
 * sure), or any single proxy that appends to it. Zero means the application is
 * reached directly: the header is wholly the client's, so no address is derived
 * and only the per-identity window applies.
 *
 * Next.js fills the header with the socket's peer only when it is absent, so it
 * never adds a hop of its own.
 */

import { isIP } from "node:net";

const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 10;

/**
 * Reads `TRUSTED_PROXY_HOPS`.
 *
 * Refuses anything that is not a small whole number rather than guessing: a
 * typo that silently fell back to the default would trust the wrong entry.
 */
export function parseTrustedProxyHops(configured: string | undefined): number {
  const value = configured?.trim();
  if (value === undefined || value === "") return DEFAULT_TRUSTED_PROXY_HOPS;

  const hops = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(hops) || hops > MAX_TRUSTED_PROXY_HOPS) {
    throw new Error(
      `TRUSTED_PROXY_HOPS must be a whole number between 0 and ${MAX_TRUSTED_PROXY_HOPS} ` +
        `(received: ${configured})`,
    );
  }
  return hops;
}

/**
 * The client address from an `X-Forwarded-For` value, or `null` when none can
 * be trusted.
 *
 * With fewer entries than trusted hops — a request that reached an inner proxy
 * without passing the outer one — the leftmost entry is used: every entry
 * present was still written by a proxy this deployment runs.
 */
export function clientAddressFromForwardedFor(
  forwardedFor: string | null | undefined,
  trustedHops: number,
): string | null {
  if (trustedHops <= 0 || !forwardedFor) return null;

  const entries = forwardedFor
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (entries.length === 0) return null;

  const candidate = entries[Math.max(0, entries.length - trustedHops)];
  return candidate === undefined ? null : normaliseAddress(candidate);
}

/**
 * One spelling per address, so a single client cannot hold several windows.
 *
 * Proxies disagree on ports and brackets, and an IPv4 client reaching a
 * dual-stack listener arrives as `::ffff:203.0.113.7`. Anything that is not an
 * address once those are removed is not trusted at all.
 */
function normaliseAddress(entry: string): string | null {
  let address = entry;

  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracketed?.[1]) address = bracketed[1];

  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(address);
  if (v4WithPort?.[1]) address = v4WithPort[1];

  address = address.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (mapped?.[1]) address = mapped[1];

  return isIP(address) === 0 ? null : address;
}

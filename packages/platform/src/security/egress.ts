/**
 * Outbound HTTP(S) from this process: only hosts on an allowlist.
 *
 * Server-side `fetch` that follows a user-controlled URL is SSRF. The few
 * destinations this product reaches are named in configuration or compiled in
 * (HIBP). This module refuses anything else before the socket opens.
 *
 * Not covered here (and not user-URL driven): SMTP (`SMTP_HOST`), the object
 * store SDK endpoint, and Web Push endpoints the browser registered. Those are
 * either fixed by the operator or inherently variable push-service hosts.
 */

export class EgressRefused extends Error {
  constructor(detail: string) {
    super(`Outbound request refused: ${detail}`);
    this.name = "EgressRefused";
  }
}

/** Have I Been Pwned Passwords range API — the only compiled-in HTTP target. */
export const HIBP_PASSWORDS_HOST = "api.pwnedpasswords.com";

/**
 * Whether `candidate` may be fetched: https only, host on the allowlist, no
 * credentials in the URL, no userinfo. Plain http only on loopback (local
 * drills) and to `plainHttpHosts`: hosts whose whole URL, scheme included, the
 * operator wrote — a monitor reached over a private network has no TLS.
 */
export function assertAllowedOutboundUrl(
  candidate: string,
  allowedHosts: readonly string[],
  plainHttpHosts: readonly string[] = [],
): URL {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new EgressRefused("not an absolute URL");
  }

  if (url.username || url.password) {
    throw new EgressRefused("URL must not carry credentials");
  }

  const host = url.hostname.toLowerCase();
  if (!host) throw new EgressRefused("URL must include a hostname");

  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const plainHttp = loopback || plainHttpHosts.some((entry) => entry.trim().toLowerCase() === host);
  if (url.protocol === "http:") {
    if (!plainHttp)
      throw new EgressRefused("http is only allowed on loopback or an operator's own host");
  } else if (url.protocol !== "https:") {
    throw new EgressRefused(`unsupported scheme ${url.protocol}`);
  }

  const allowed = new Set(allowedHosts.map((entry) => entry.trim().toLowerCase()).filter(Boolean));
  if (!allowed.has(host)) {
    throw new EgressRefused(`host ${host} is not on the egress allowlist`);
  }

  return url;
}

/**
 * Hosts this process may reach over HTTP(S): HIBP plus any operator hosts
 * (for example the dead-man switch hostname). Callers pass those hosts; this
 * module never reads the environment.
 */
export function httpEgressAllowlist(extraHosts: readonly string[] = []): string[] {
  const hosts = new Set<string>([HIBP_PASSWORDS_HOST]);
  for (const entry of extraHosts) {
    const host = entry.trim().toLowerCase();
    if (host) hosts.add(host);
  }
  return [...hosts].sort((a, b) => a.localeCompare(b));
}

/**
 * `fetch` that refuses before connecting when the URL is not allowlisted.
 * `plainHttpHosts` as in `assertAllowedOutboundUrl`.
 */
export function guardedFetch(
  allowedHosts: readonly string[],
  fetchImpl: typeof fetch = fetch,
  plainHttpHosts: readonly string[] = [],
): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assertAllowedOutboundUrl(raw, allowedHosts, plainHttpHosts);
    return fetchImpl(input, init);
  }) as typeof fetch;
}

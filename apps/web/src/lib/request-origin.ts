/**
 * Whether a state-changing request to `/api/*` came from this application's
 * own pages.
 *
 * Server actions get this check from Next itself, which compares `Origin` with
 * `Host`. Route handlers get nothing: the session cookie is `SameSite=Lax`, which
 * keeps it off a cross-site `fetch` POST in today's browsers, but that is one
 * browser policy standing between another site and the books. This is the
 * second.
 *
 * The rule, for anything other than GET, HEAD and OPTIONS:
 *
 * - `Sec-Fetch-Site`, when the browser sends it, must say `same-origin` (or
 *   `none`, a request the person started themselves). `same-site` is refused
 *   too: the object store's host is a sibling name, and nothing it serves has
 *   any business posting to the application.
 * - `Origin`, when present, must name the host the request was addressed to
 *   (`X-Forwarded-Host`, else `Host`) or the configured `APP_URL`. `Origin:
 *   null` — a sandboxed frame, a `data:` page — is refused.
 * - A request carrying neither header is refused. Every client this
 *   application has is a page of its own, and a browser sends `Origin` on any
 *   request that is not a GET or a HEAD (and `Sec-Fetch-Site` on a secure
 *   origin): the offline queue's `/api/sync`, the photographs' `/api/attachments`,
 *   the push subscription and the page views are all such requests. What
 *   arrives with neither was sent by something that is not a browser, or by a
 *   browser through something that stripped both — and either may be carrying
 *   a session cookie somebody copied. Reads stay open, the health checks
 *   among them.
 *
 * Pure, and free of `server-only`, so the proxy and a test can both call it.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isStateChanging(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

export type OriginVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: "cross-site" | "foreign-origin" | "opaque-origin" | "no-origin";
    };

function hostOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/** The first value of a header a chain of proxies may have appended to. */
function firstValue(header: string | null): string | null {
  const first = header?.split(",")[0]?.trim().toLowerCase();
  return first ? first : null;
}

export function judgeRequestOrigin(headers: Headers, appUrl?: string | undefined): OriginVerdict {
  const fetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return { allowed: false, reason: "cross-site" };
  }

  const origin = headers.get("origin")?.trim();
  if (!origin) return fetchSite ? { allowed: true } : { allowed: false, reason: "no-origin" };
  if (origin === "null") return { allowed: false, reason: "opaque-origin" };

  const claimed = hostOf(origin);
  if (!claimed) return { allowed: false, reason: "foreign-origin" };

  const addressed = [
    firstValue(headers.get("x-forwarded-host")),
    firstValue(headers.get("host")),
    hostOf(appUrl),
  ];
  return addressed.includes(claimed)
    ? { allowed: true }
    : { allowed: false, reason: "foreign-origin" };
}

/** The JSON media type, with or without parameters (`; charset=utf-8`). */
export function isJsonContentType(contentType: string | null): boolean {
  const essence = contentType?.split(";")[0]?.trim().toLowerCase();
  return essence === "application/json";
}

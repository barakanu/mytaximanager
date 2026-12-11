import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { log } from "@mtm/platform/observability";
import { createNonce, currentContentSecurityPolicy } from "@/lib/csp";
import { isStateChanging, judgeRequestOrigin } from "@/lib/request-origin";

/**
 * This is a Next.js Proxy (`proxy.ts`), not Express-style middleware: it sits
 * in front of the application and decides two things before a request reaches
 * it.
 *
 * - A state-changing request to `/api/*` from anywhere but this application's
 *   own pages is refused (`@/lib/request-origin`). One door for every route
 *   handler, including any added later, rather than a check each of them has to
 *   remember. Server actions are not routed through here for this: Next already
 *   compares their `Origin` with `Host`.
 * - Every other response gets a Content-Security-Policy with a nonce of its
 *   own. The policy goes on the request too, which is where Next reads the
 *   nonce from to put it on the scripts it renders (`lib/csp.ts`). Every page is
 *   rendered per request — the root layout reads the request's locale — so
 *   there is no prerendered HTML whose scripts would lack it.
 */
export function proxy(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith("/api/") && isStateChanging(request.method)) {
    const verdict = judgeRequestOrigin(request.headers, process.env.APP_URL);
    if (!verdict.allowed) {
      log("warn", "request.origin.refused", {
        reason: verdict.reason,
        path: request.nextUrl.pathname,
      });
      // Deliberately not the application's own refusal body. `code` and
      // `messageKey` are how a device tells this application's verdict from a
      // proxy's or a portal's (`@mtm/domain/offline/outcome`), and this refusal is
      // about where the request came from, never about what it carried. A body
      // with neither reads as something in between, so a queued entry or a
      // photograph stays on the device until it can be sent from one of this
      // application's own pages.
      return NextResponse.json({ refused: "origin" }, { status: 403 });
    }
  }

  const nonce = createNonce();
  const policy = currentContentSecurityPolicy(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("content-security-policy", policy);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

// Everything except the framework's own internals, matching `next.config.ts`.
// A response header on `/_next/hmr` breaks the development server's socket
// upgrade, which leaves an application that renders correctly and responds to
// nothing — the worst kind of failure to diagnose.
export const config = {
  matcher: ["/((?!_next/).*)"],
};

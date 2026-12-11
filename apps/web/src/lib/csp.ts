/**
 * Content-Security-Policy, as a string.
 *
 * Built here rather than in `next.config` because the object store's origin is
 * an environment value and the config's headers function is evaluated at build
 * time — a production image would otherwise ship a policy that cannot talk to
 * the store the phone uploads to.
 *
 * Separate from `proxy.ts` so the policy can be read by a test without a
 * request: a directive quietly lost is the kind of regression nobody notices
 * until it is the one holding something back.
 */

import { storagePublicOrigin } from "@mtm/services/environment";

export interface CspEnvironment {
  readonly storagePublicUrl?: string | undefined;
  readonly appUrl?: string | undefined;
  readonly filesDomain?: string | undefined;
  readonly isDevelopment: boolean;
}

/** Origins the page is allowed to reach beyond its own. */
export function extraOrigins(environment: CspEnvironment): string[] {
  const origins = new Set<string>();
  for (const raw of [environment.storagePublicUrl, environment.appUrl]) {
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // An unparseable URL is not an origin to allow.
    }
  }
  const files = environment.filesDomain;
  if (files && !files.includes("://")) {
    origins.add(`https://${files}`);
  }
  return [...origins];
}

/**
 * A fresh nonce for one response: 128 random bits, base64.
 *
 * Web Crypto rather than `node:crypto`, so the proxy can call it whichever
 * runtime it is given.
 */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The policy, with the nonce this response's scripts carry.
 *
 * Scripts run only with the nonce (`'strict-dynamic'` lets those scripts load
 * the chunks they import). Next reads the nonce back out of this header on the
 * request and puts it on every script it renders, so no page has to. There is
 * no `'unsafe-inline'` for scripts: an injected `<script>` or `onerror=` does
 * not run. Without a nonce — a response that is not a page — no inline script
 * is allowed at all.
 *
 * `style-src` keeps `'unsafe-inline'`, because React writes `style` attributes
 * (bar widths, progress fills) and neither a nonce nor a hash can cover an
 * attribute. A build narrows the element side with `style-src-elem 'self'`, so
 * an injected `<style>` block is refused while those attributes still render:
 * the stylesheet is a file under `/_next/static` — Next only inlines it as a
 * `<style>` element under `experimental.inlineCss`, which is off — and no
 * source here writes a `<style>` element. A style cannot run code, and the
 * policy on scripts is what the nonce is for.
 */
export function contentSecurityPolicy(environment: CspEnvironment, nonce?: string): string {
  const extras = extraOrigins(environment);
  const connect = ["'self'", ...extras].join(" ");
  const img = ["'self'", "blob:", "data:", ...extras].join(" ");
  const script = [
    "'self'",
    ...(nonce ? [`'nonce-${nonce}'`, "'strict-dynamic'"] : []),
    // React rebuilds server error stacks with eval while developing; a build
    // never needs it.
    ...(environment.isDevelopment ? ["'unsafe-eval'"] : []),
  ].join(" ");

  const directives = [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    // The element side is narrowed in a build so an injected `<style>` block is
    // refused. `style-src-attr` is deliberately absent: it falls back to
    // `style-src`, which keeps React's `style` attributes. A browser that does
    // not know `style-src-elem` ignores this line and is exactly as it was.
    // Not while developing — the dev overlay writes its own `<style>` elements.
    ...(environment.isDevelopment ? [] : ["style-src-elem 'self'"]),
    `img-src ${img}`,
    `connect-src ${connect}`,
    "font-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (environment.appUrl?.startsWith("https://")) {
    directives.push("upgrade-insecure-requests");
  }
  return directives.join("; ");
}

/** The policy for the process as it is running, for a response carrying `nonce`. */
export function currentContentSecurityPolicy(nonce?: string): string {
  return contentSecurityPolicy(
    {
      // The host upload and download links are signed for, as storage itself
      // decides it (the public URL, or the endpoint when there is none). A copy
      // of that fallback here once read only the public URL, and a store
      // configured by its endpoint alone signed links the page was then
      // forbidden to reach: every photograph queued on the device for ever.
      storagePublicUrl: storagePublicOrigin() ?? undefined,
      appUrl: process.env.APP_URL,
      filesDomain: process.env.FILES_DOMAIN,
      isDevelopment: process.env.NODE_ENV === "development",
    },
    nonce,
  );
}

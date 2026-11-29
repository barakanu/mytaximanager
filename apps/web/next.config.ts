import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnvironment } from "dotenv";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
// The one cookie rule, where the application reaches it too.
import { cookieSecurity } from "@mtm/services/environment";
import { resolveBuildInfo } from "./src/lib/resolve-build-info";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

// One `.env` for the whole workspace. Next only looks in the application's own
// directory, so without this a developer running `pnpm dev` would silently get
// an application with no database rather than an error saying so.
loadEnvironment({ path: path.join(repoRoot, ".env"), quiet: true });

// Baked into the bundle so every page footer can name the build without
// probing git (or inventing a hash) at request time. Docker passes
// `MTM_GIT_SHA` because the image context has no `.git`.
const buildInfo = resolveBuildInfo();

/** The host of a URL, as a list of zero or one — an unparseable value allows nothing. */
function hostnameOf(url: string | undefined): string[] {
  if (!url) return [];
  try {
    return [new URL(url).hostname];
  } catch {
    return [];
  }
}

const nextConfig: NextConfig = {
  // Produces a self-contained server bundle, so the runtime image ships without
  // node_modules and stays small. Tracing starts at the repo root so workspace
  // packages the app imports are included, not just apps/web.
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  env: {
    MTM_BUILD_VERSION: buildInfo.version,
    MTM_BUILD_COMMIT: buildInfo.commit,
    MTM_BUILD_LICENSE: buildInfo.license,
    MTM_BUILD_TIME: buildInfo.builtAt,
    MTM_BUILD_SOURCE_URL: buildInfo.sourceUrl ?? "",
  },
  transpilePackages: ["@mtm/domain", "@mtm/platform", "@mtm/services"],
  // Workspace source is transpiled; only genuinely external runtimes belong
  // here. Listing a package in both lists is a contradiction Turbopack refuses.
  serverExternalPackages: [
    "@mtm/database",
    "@prisma/client",
    "@prisma/adapter-pg",
    "pg",
    "nodemailer",
    "web-push",
    "@aws-sdk/client-s3",
    "@aws-sdk/s3-request-presigner",
  ],
  reactStrictMode: true,
  poweredByHeader: false,
  logging: { fetches: { fullUrl: false } },
  // The production container's root is read-only (`docker-compose.yml`). Next
  // would otherwise rewrite prerender bodies under `.next/server/app` on every
  // hit to `/icon.svg` and `/manifest.webmanifest`, which is outside the
  // tmpfs kept for `.next/cache`, and the log fills with EROFS. Memory holds
  // what must be cached; the disk is not asked.
  experimental: {
    isrFlushToDisk: false,
  },
  // Route strings are checked at build time: a link to a page that does not
  // exist becomes a type error rather than a 404 someone finds later.
  typedRoutes: true,
  // No route exports `dynamic`. Every page is rendered per request already —
  // the locale is read from the request's cookie or headers on every page, the
  // session on every signed-in one — and since Next 15 a route handler is not
  // cached unless it opts in with `force-static`: `next build` lists every
  // route as dynamic (ƒ) without the flag. Five handlers carried
  // `force-dynamic` and five did not, for the same behaviour.
  // The development server refuses its own hot-reload socket when the browser
  // arrives on an origin it did not expect — and a refused socket means React
  // never hydrates, leaving a page that renders correctly and responds to
  // nothing. The loopback spellings are the same machine; APP_URL's host is the
  // name the app is reached by when it is not, such as a development machine
  // behind a reverse proxy (https://mytaximanager.dev-box.example).
  allowedDevOrigins: ["localhost", "127.0.0.1", "[::1]", ...hostnameOf(process.env.APP_URL)],

  async headers() {
    return [
      {
        // Everything except the framework's own internals. Applying response
        // headers to `/_next/hmr` breaks the development server's socket
        // upgrade, which leaves an application that renders correctly and
        // responds to nothing — the worst kind of failure to diagnose.
        source: "/((?!_next/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // `frame-ancestors 'none'` and X-Frame-Options stop framing; neither
          // touches `window.open`. Without this, a page that opened the
          // application keeps a handle to the signed-in tab and can navigate it
          // to a look-alike. Nothing here is ever opened as a popup, and the one
          // outbound link already passes `noopener`
          // (`features/documents/attachment-list.tsx`), so severing the relationship
          // costs nothing.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Over TLS exactly when cookies are Secure: one rule for both.
          ...(cookieSecurity(process.env).secure
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=63072000; includeSubDomains; preload",
                },
              ]
            : []),
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);

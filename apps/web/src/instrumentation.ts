import type { Instrumentation } from "next";

/**
 * Next.js instrumentation hook.
 *
 * `register` runs once before the server takes traffic: it refuses to start
 * with a malformed setting or with another service's credentials, then names
 * the process in its log lines. A failure is that line — local and CI stay
 * quiet, and nothing is sent off the machine.
 *
 * `onRequestError` is how a server-side failure reaches anyone. Next catches
 * errors thrown while rendering, in a route handler, a server action or the
 * proxy, and shows the reader an error screen with a digest; without this hook
 * the error itself went nowhere but the process's own stderr.
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "edge") return;

  // The gate the worker holds too, read once before any traffic: another
  // service's credential, an insecure deployment setting (the images set both
  // MTM_REFUSE_* flags; the end-to-end server runs this bundle without them),
  // and a malformed setting that would otherwise fail every sign-in as an
  // unexplained internal error.
  const { refuseUnsafeStart } = await import("@mtm/services/environment");
  refuseUnsafeStart();

  const { initObservability } = await import("@mtm/platform/observability/node");
  await initObservability({ service: "mtm-web" });

  // What `onRequestError` below does not report, the server does not print.
  const { quietReaderDisconnects } = await import("@/lib/request-errors");
  quietReaderDisconnects();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const { isReaderDisconnect } = await import("@/lib/request-errors");
  if (isReaderDisconnect(error)) return;
  const { captureException } = await import("@mtm/platform/observability");
  // The route's file path, never the request's: `/drivers/[id]` says where,
  // `/drivers/0b6f…?token=` says who. Headers carry the session cookie.
  captureException(error, {
    surface: "request",
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    ...(context.renderSource ? { renderSource: context.renderSource } : {}),
  });
};

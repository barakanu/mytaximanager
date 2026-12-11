/**
 * What a server action's rejection in the browser means for the form that called it.
 *
 * A server action is a `fetch`. With no network it rejects on the client, and a
 * rejection inside `useActionState` goes to the nearest error boundary — which
 * replaced the whole screen with "something went wrong" and threw away every
 * field the manager had typed. Only the framework's own navigations belong to
 * the boundary; everything else is answered inside the form.
 */

export type ActionFailure =
  /** A `redirect()` or `notFound()`: the router's to handle, not a failure. */
  | "navigation"
  /**
   * The session is gone: the action answered with the redirect to the sign-in
   * screen that every session check throws. Followed, it would replace the
   * form and everything typed into it; the form answers it in place instead.
   */
  | "signedOut"
  /** The request did not reach the application, or its answer did not come back. */
  | "network"
  /** The application answered, and something went wrong. */
  | "unexpected";

/**
 * Next's code for "the answer was not a server action's answer" — what a
 * captive portal's login page or a proxy's error page comes back as.
 */
const UNEXPECTED_RESPONSE_CODE = "E394";

/** Where `requireUser` sends a request that carries no session. */
const SIGN_IN_PATH = "/sign-in";

export function classifyActionFailure(error: unknown, online: boolean): ActionFailure {
  const digest =
    error !== null && typeof error === "object" && "digest" in error ? error.digest : undefined;
  if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) {
    // `NEXT_REDIRECT;<type>;<url>;<status>;` — the url is the third field.
    const url = digest.split(";")[2] ?? "";
    const path = url.split("?")[0];
    return path === SIGN_IN_PATH ? "signedOut" : "navigation";
  }
  if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK")) {
    return "navigation";
  }
  if (!online) return "network";
  // `fetch` rejects with a TypeError, whatever each browser writes in it
  // ("Failed to fetch", "Load failed", "NetworkError when attempting…").
  if (error instanceof TypeError) return "network";
  if (
    error !== null &&
    typeof error === "object" &&
    "__NEXT_ERROR_CODE" in error &&
    error.__NEXT_ERROR_CODE === UNEXPECTED_RESPONSE_CODE
  ) {
    return "network";
  }
  return "unexpected";
}

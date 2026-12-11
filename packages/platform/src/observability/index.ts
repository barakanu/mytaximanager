/**
 * Observability for a private, self-hosted ledger.
 *
 * Always emits a single-line JSON log so a deployment can grep without a stack.
 * A failure stays in that line. Nothing in this package sends it elsewhere.
 *
 * Product events carry no names, amounts or identifiers. They exist to answer
 * "which screens are used", not to reconstruct anybody's books.
 *
 * The server reports every request error with the digest the error screen
 * shows (`onRequestError` in `apps/web/src/instrumentation.ts`).
 *
 * Every line in the repository is written by `log` in `./log`, including the
 * two below: the same three fields first — `at`, `level`, `event` — whichever
 * process wrote it. The level is in the line as well as in the stream it goes
 * to, because `docker logs` merges stdout and stderr and a line pasted into a
 * message has left both behind.
 */

import { log } from "./log";
import { describeError, scrubContext } from "./scrub";
import { armedService } from "./state";

export { log, type Log } from "./log";

/**
 * Reports an unexpected failure as one line.
 *
 * The line is named `event` — `exception` unless the caller has a name of its
 * own for what failed, such as a job's `<job>.failed` — and carries
 * `reported: true`, which is how a reader tells that line from one that only
 * records a retry of the same slot. One failure is one line: a caller that
 * reports does not also log.
 *
 * The line carries the error's class, code, digest and stack frames, and the
 * frames, and the caller's context after `scrubContext` — never the message,
 * which is where values end up (`scrub.ts`).
 */
export function captureException(
  error: unknown,
  context: Record<string, unknown> = {},
  event = "exception",
): void {
  const safeContext = scrubContext(context);
  log("error", event, {
    service: armedService(),
    ...safeContext,
    ...describeError(error),
    reported: true,
  });
}

/**
 * Privacy-first product telemetry.
 *
 * Names are verbs about the product surface (`page.view`, `sync.flush`), never
 * about people or money. Payloads must stay free of PII and ledger amounts.
 */
export function trackEvent(
  name: string,
  properties: Record<string, string | number | boolean> = {},
): void {
  log("info", "product", { service: armedService(), name, ...properties });
}

import { activityStartRefusal, isPermanentDatabaseRefusal } from "@mtm/database";
import { AppError, errorName } from "@mtm/domain/errors";
import type { ErrorCode, MessageParams } from "@mtm/domain/sync";
import { log } from "@mtm/platform/observability";
import { beforeActivityStart } from "./activity-start";

/**
 * What a caught error means, said once for everyone who answers for one.
 *
 * Three callers answer a failure: a form (`failure` in the web app's
 * `lib/form-action.ts`), a route (`errorResponse` in its `lib/api-response.ts`)
 * and the device's queue (`applyQueuedOperation`, `../sync/apply.ts`). Each
 * used to decide on its own what an error was, and they had drifted: a route
 * answered a refusal the database will repeat as a 500 — "try again later" to
 * the device — where the queue answered it as a conflict, and each logged in a
 * shape of its own. Each now shapes this description into its own answer, and
 * none of them decides.
 *
 * Here and not in the domain because the conflict case is a question for the
 * database package (`isPermanentDatabaseRefusal`), which the domain does not
 * know and the web app may not import.
 */
export interface FailureDescription {
  /**
   * - `refused`: the service's own verdict, an `AppError` — its key, its
   *   arguments and its status go back as they are; a busy credential check
   *   is one of these (`auth.busy`, 503).
   * - `conflict`: a unique, a CHECK, an EXCLUDE or a trigger the database
   *   refused, which it will refuse again on every retry. The constraint's
   *   own name stays out of the answer: it names internal schema.
   * - `unexpected`: anything else — a database blip, a programming error. It
   *   says nothing about the data, so a device keeps what it sent; and it is
   *   the one kind logged, here, once.
   */
  readonly kind: "refused" | "conflict" | "unexpected";
  readonly code: ErrorCode;
  readonly status: number;
  readonly messageKey: string;
  readonly params?: MessageParams;
  readonly details?: unknown;
}

const CONFLICT: FailureDescription = {
  kind: "conflict",
  code: "CONFLICT",
  status: 409,
  messageKey: "errors.CONFLICT",
};

const UNEXPECTED: FailureDescription = {
  kind: "unexpected",
  code: "INTERNAL",
  status: 500,
  messageKey: "errors.INTERNAL",
};

/**
 * Describes `error`, logging it as `event` when nobody anticipated it.
 *
 * The log line names the error's class and nothing of its message, which may
 * carry SQL, an amount or a name; `fields` adds what the caller knows that is
 * safe to write (a mutation id, a dataset's name).
 */
export function describeFailure(
  error: unknown,
  event: string,
  fields: Readonly<Record<string, unknown>> = {},
): FailureDescription {
  // A fact the database refused for preceding the first day is the refusal
  // the services give it, naming that day: the trigger is the services'
  // twin, and meets only the write that raced a move of the first day.
  const firstDay = activityStartRefusal(error);
  if (firstDay) return describeFailure(beforeActivityStart(null, firstDay), event, fields);
  if (error instanceof AppError) {
    return {
      kind: "refused",
      code: error.code,
      status: error.status,
      messageKey: error.messageKey,
      ...(error.params ? { params: error.params } : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  }
  if (isPermanentDatabaseRefusal(error)) return CONFLICT;
  log("error", event, { ...fields, error: errorName(error) });
  return UNEXPECTED;
}

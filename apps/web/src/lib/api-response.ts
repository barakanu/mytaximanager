import "server-only";

import { NextResponse } from "next/server";
import {
  type ApiErrorBody,
  type ErrorCode,
  type MessageParams,
  OTHER_ACCOUNT_KEY,
  QUEUE_OWNER_HEADER,
} from "@mtm/domain/sync";
import { describeFailure } from "@mtm/services";
import { isJsonContentType } from "@/lib/request-origin";
import { type SignedInUser, readCurrentUser } from "@/lib/session";

/**
 * What every route handler answers with.
 *
 * One body for every refusal — `ApiErrorBody` (`@mtm/domain/sync`), the shape
 * `AppError.toResponseBody` already gives — because the device reads those
 * answers to decide what to keep (`@mtm/domain/offline/outcome`), and a 401 that
 * came back as `{ code }` on one route and `{ code, messageKey }` on the next
 * was a body only half the readers understood.
 *
 * The order a handler follows mirrors the server actions' (`@/lib/form-action`):
 * session, then input — ids checked with `isUuid` (`@/lib/uuid`) before they
 * reach a UUID column, bodies read only when they say they are JSON — then the
 * service call, whose failure goes through `errorResponse`.
 */

export function apiError(
  status: number,
  code: ErrorCode,
  messageKey: string,
  params?: MessageParams,
): NextResponse {
  const body: ApiErrorBody = { code, messageKey, ...(params ? { params } : {}) };
  return NextResponse.json(body, { status });
}

const unauthenticated = (): NextResponse =>
  apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");

export const forbidden = (): NextResponse =>
  apiError(403, "NOT_AUTHORISED", "errors.NOT_AUTHORISED");

export const invalidInput = (messageKey = "errors.INVALID_INPUT"): NextResponse =>
  apiError(422, "INVALID_INPUT", messageKey);

/**
 * The answer for a failed service call: the route's adapter over
 * `describeFailure` (`@mtm/services`), as `failure` is the form's.
 *
 * The service's own verdict goes back as it is, with its status. A refusal
 * the database will repeat is a 409 conflict, which the device reads as a
 * verdict on what it sent rather than a reason to send it again for ever.
 * Anything else was logged there, as `event`, by name only — never a message
 * that might carry SQL or a figure — and is answered 500, which the device
 * reads as "try again later".
 */
export function errorResponse(error: unknown, event: string): NextResponse {
  const { status, code, messageKey, params, details } = describeFailure(error, event);
  return NextResponse.json(
    {
      code,
      messageKey,
      ...(params ? { params } : {}),
      ...(details !== undefined ? { details } : {}),
    },
    { status },
  );
}

/** The signed-in user, or the 401 to answer with. */
export async function authenticate(): Promise<SignedInUser | NextResponse> {
  return (await readCurrentUser()) ?? unauthenticated();
}

/**
 * The request's JSON body, or the answer refusing it.
 *
 * Only a body that says it is `application/json` is parsed. `request.json()`
 * reads whatever arrives, and `text/plain` is one of the types a page on
 * another site may post without asking the browser's permission first — the
 * one cross-site write a JSON endpoint would otherwise accept. A body that is
 * not valid JSON reads as `null`, for the caller's schema to refuse.
 */
export async function readJson(request: Request): Promise<{ body: unknown } | NextResponse> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return apiError(415, "INVALID_INPUT", "errors.INVALID_INPUT");
  }
  const body: unknown = await request.json().catch(() => null);
  return { body };
}

/**
 * Refuses a queued request sent on behalf of an account other than the session's.
 *
 * The server half of the queue's owner rule (`@mtm/domain/offline/owner` is the
 * device's): the device names whose items these are, and a session that is
 * someone else's is told so — before the role, so a tab still sending for an
 * account that signed out hears about the wrong person, not about what the
 * person now signed in may do. A request that names no owner is let through:
 * a form posting directly, or a device on a release from before owners were
 * named.
 */
export function refuseOtherAccount(request: Request, userId: string): NextResponse | null {
  const claimed = request.headers.get(QUEUE_OWNER_HEADER);
  if (!claimed || claimed === userId) return null;
  return apiError(409, "CONFLICT", OTHER_ACCOUNT_KEY);
}

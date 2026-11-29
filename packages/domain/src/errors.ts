/**
 * How the application says no.
 *
 * Two shapes, one for each side of the services layer:
 *
 * - `DomainRefusal` is what a business rule throws: a catalogue key, the
 *   arguments its sentence needs, and an English message for the log. It
 *   knows nothing of HTTP or of the device's queue.
 * - `AppError` is what crosses to a form, a route or the device: the same key,
 *   plus a stable code the offline client acts on — retry later, or drop the
 *   operation for good — and a status. It is built only through the factories
 *   below; a missing one is added here rather than constructed at a call site.
 *
 * The message shown to the reader is resolved from `messageKey` through the
 * translation catalogue, so no user-facing wording lives in this layer. The
 * codes, the arguments and the keys the device branches on are the queue's
 * wire protocol, `sync.ts`.
 */

import { type ErrorCode, MUTATION_REUSED_KEY, type MessageParams } from "./sync";

/**
 * A business rule said no.
 *
 * Every rule in the domain refuses in this one shape. What the refusal is
 * about is its key, never its class: a caller reads `messageKey` and
 * `params`, and hands them on — `refusedInput` does it for a service.
 */
export class DomainRefusal extends Error {
  /** Key into the message catalogue, so the caller can translate it. */
  readonly messageKey: string;
  readonly params: MessageParams | undefined;

  constructor(messageKey: string, message: string, params?: MessageParams) {
    super(message);
    this.name = "DomainRefusal";
    this.messageKey = messageKey;
    this.params = params;
  }
}

/**
 * One rule an input breaks, before anything is thrown: the field it is about,
 * the key that says why, and the log's wording.
 *
 * A rule that a form and a writer both apply returns these rather than
 * throwing, so a schema can put each beside its field and the writer can
 * refuse on the first — the same rule, typed once.
 */
export interface RuleBreach {
  readonly field: string;
  readonly messageKey: string;
  readonly message: string;
  readonly params?: MessageParams;
}

/** Refuses on the first breach; does nothing when the input broke none. */
export function refuseFirst(breaches: readonly RuleBreach[]): void {
  const [first] = breaches;
  if (first) throw new DomainRefusal(first.messageKey, first.message, first.params);
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  /** Key into the message catalogue, so the caller can translate it. */
  readonly messageKey: string;
  readonly params: MessageParams | undefined;
  readonly details: unknown;

  /** Through a factory below, never at a call site. */
  constructor(options: {
    code: ErrorCode;
    status: number;
    messageKey: string;
    message: string;
    params?: MessageParams | undefined;
    details?: unknown;
  }) {
    super(options.message);
    this.name = "AppError";
    this.code = options.code;
    this.status = options.status;
    this.messageKey = options.messageKey;
    this.params = options.params;
    this.details = options.details;
  }

  /** Shape returned to the client. Never leaks internals. */
  toResponseBody() {
    return {
      code: this.code,
      messageKey: this.messageKey,
      ...(this.params ? { params: this.params } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export const notAuthenticated = () =>
  new AppError({
    code: "NON_AUTHENTICATED",
    status: 401,
    messageKey: "errors.NON_AUTHENTICATED",
    message: "No valid session",
  });

export const notAuthorised = () =>
  new AppError({
    code: "NOT_AUTHORISED",
    status: 403,
    messageKey: "errors.NOT_AUTHORISED",
    message: "Insufficient permissions",
  });

/**
 * The fleet's trial or payment has run out: it may read its books and write
 * nothing.
 *
 * A 403 like a role that may not record, on purpose: the device keeps an entry
 * a 403 refuses and offers it again, so what was typed before the payment
 * arrived is not lost to it (`blockedBy` in `@mtm/domain/offline/outcome`).
 */
export const subscriptionRequired = () =>
  new AppError({
    code: "NOT_AUTHORISED",
    status: 403,
    messageKey: "billing.writeBlocked",
    message: "The fleet's subscription does not allow writing",
  });

/**
 * What a "not found" can be about, as the catalogue key that names it.
 *
 * `errors.NOT_FOUND` reads "{what} introuvable": the subject has to arrive as a
 * key the reader's catalogue can translate, or a French screen says
 * "Expense introuvable".
 */
export type NotFoundSubject =
  | "motorcycle.one"
  | "paper.one"
  | "driver.one"
  | "driver.assignment"
  | "expense.one"
  | "contribution.one"
  | "contribution.partner"
  | "debt.one"
  | "debt.repayment"
  | "sale.one"
  | "payout.one"
  | "payout.partner"
  | "cashCount.one"
  | "attachment.one"
  | "logbook.one"
  | "ledgerKind.REVENUE"
  | "cashbook.movement"
  | "history.change"
  | "settings.account"
  | "settings.passkey"
  | "settings.totp"
  | "task.one"
  | "standDown.one"
  | "suspension.one"
  | "motorcycleTerms.one"
  | "workingWeek.one"
  | "admin.fleet"
  | "billing.payment"
  | "invitations.one";

export const notFound = (what: NotFoundSubject) =>
  new AppError({
    code: "NOT_FOUND",
    status: 404,
    messageKey: "errors.NOT_FOUND",
    message: `${what} not found`,
    params: { what },
  });

/**
 * A mutation id already recorded, arriving with different figures.
 *
 * The id is what makes a replay harmless, so it has to mean one write. A form
 * whose first submission landed but whose answer never came back, then edited
 * and sent again under the same id, would otherwise be told "duplicate" and
 * the correction would vanish without a word.
 */
export const mutationReused = () =>
  conflict(MUTATION_REUSED_KEY, "This mutation id was already recorded with different values");

/** A fact a replay is compared on: a figure, a party, an account, a day. */
export type MutationFact = string | number | boolean | Date | null | undefined;

/**
 * The same write, or a different one wearing its id.
 *
 * The facts a writer names are every fact its request decides and its record
 * stores, except free text, except what is derived from the rest, and except
 * what can be corrected later without voiding — not only what moves money, as
 * `MutationFacts` in `packages/services/src/ledger/write-path.ts` sets out. Every fact
 * named on either side is compared, and an absent one reads as null: a stored
 * account the retry leaves out is a different write, not a detail the retry did
 * not mention.
 */
export function assertSameMutation(
  stored: Readonly<Record<string, MutationFact>>,
  incoming: Readonly<Record<string, MutationFact>>,
): void {
  const fields = new Set([...Object.keys(stored), ...Object.keys(incoming)]);
  for (const field of fields) {
    if (comparable(stored[field]) !== comparable(incoming[field])) throw mutationReused();
  }
}

/** A stored `date` column and a business day compare as the same calendar day. */
function comparable(value: MutationFact): string | number | boolean | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value;
}

export const invalidInput = (
  messageKey: string,
  message: string,
  params?: MessageParams,
  details?: unknown,
) => new AppError({ code: "INVALID_INPUT", status: 422, messageKey, message, params, details });

/**
 * A business rule's refusal, handed on as invalid input with its own key and
 * its own arguments — never one key standing in for every refusal a rule has.
 */
export const refusedInput = (refusal: DomainRefusal) =>
  invalidInput(refusal.messageKey, refusal.message, refusal.params);

export const conflict = (
  messageKey: string,
  message: string,
  params?: MessageParams,
  details?: unknown,
) => new AppError({ code: "CONFLICT", status: 409, messageKey, message, params, details });

/**
 * Refused for now, not for good: a throttle or a quota is spent, and the same
 * request will be accepted later (429).
 *
 * A device reads the status as "keep it and try again", so this is never the
 * answer to something that is wrong with the request itself.
 */
export const tooManyRequests = (messageKey: string, message: string, params?: MessageParams) =>
  new AppError({ code: "CONFLICT", status: 429, messageKey, message, params });

/**
 * A credential check the server turned away before comparing anything: the
 * process-wide scrypt limiter's waiting line was full (503).
 *
 * Not a wrong password, and not a spent attempt — the attempt is handed back
 * before this is raised. "Busy, try again in a few seconds" is the truth.
 */
export const credentialCheckBusy = () =>
  new AppError({
    code: "CONFLICT",
    status: 503,
    messageKey: "auth.busy",
    message: "Too many credential checks are already in progress",
  });

/**
 * Needed now and unavailable: try the same request again shortly (503).
 *
 * Used when an outbound check the write depends on — a breached-password
 * corpus lookup — cannot be completed. Fail closed, not a wrong password.
 */
export const serviceUnavailable = (messageKey: string, message: string) =>
  new AppError({ code: "CONFLICT", status: 503, messageKey, message });

/** Safe to log: a class name, never a message that might contain SQL. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Unknown";
}

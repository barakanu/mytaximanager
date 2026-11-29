import { z } from "zod";

/**
 * Whether a string is an id this system could have minted.
 *
 * One directory held four answers to that question — the same regex copied by
 * hand into `load-record.ts` and `expense-scope.ts`, and a private `z.uuid()`
 * in each of `api-response.ts` and `form-action.ts`, two modules that describe
 * themselves as mirrors. None of them was canonical, so the fifth spelling was
 * as likely as not. This is the one to call.
 *
 * It is deliberately stricter than the `uuid` column the value ends up in.
 * PostgreSQL swallows any thirty-two hex digits; this refuses a version or a
 * variant nibble no generator here produces. Every id in these books comes
 * from Prisma's `uuid(7)` or from the browser's `crypto.randomUUID()`, which
 * is a v4, so nothing the fleet ever recorded is refused — only junk, and one
 * database round-trip earlier than before.
 *
 * Inside a zod object schema, keep writing `z.uuid()` as the domain's input
 * schemas (`@mtm/domain/validation`) do. "One obvious way" is about the
 * predicate; rewriting those fields as `.refine(isUuid)` would be churn.
 */
const recordId = z.uuid();

export function isUuid(value: unknown): value is string {
  return recordId.safeParse(value).success;
}

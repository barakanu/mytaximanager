import "server-only";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import type { ZodError } from "zod";
import { fieldMessageKeys, voidInputSchema } from "@mtm/domain/validation";
import { describeFailure } from "@mtm/services";
import { text } from "@/lib/form-fields";
import { cashCountHref, driverHref, logEntryHref, motorcycleHref } from "@/lib/routes";
import { type FormAnswer, type SignedInUser, isFormAnswer } from "@/lib/session";

/** When a create was opened from getting started, go back there instead. */
export function redirectIfFromSetup(formData: FormData): void {
  if (text(formData, "from") === "setup") redirect("/settings/setup");
}

/**
 * What every server action shares: the one shape, and the plumbing behind it.
 *
 * Every action a form binds is `(previous: FormState, formData: FormData) =>
 * Promise<FormState>` — the one exception is signing out, which has nothing
 * to answer but the sign-in page. Keep that shape so forms bind the same way.
 * In order:
 *
 * 1. The session check comes first, outside any `try`: `userForAction` or
 *    `managerForAction`, returning the answer it gets instead of a user
 *    (`isFormAnswer`). The form then says "session expirée" beside the fields
 *    that still hold what was typed, with a way to sign in. A redirect would
 *    not do here — the router follows the redirect an action throws and the
 *    sign-in page replaces the form.
 * 2. The fields are read (`@/lib/form-fields`) and parsed by the domain's
 *    schema, and nothing else: an id, a mutation id, a reason a correction
 *    owes, an acknowledgement are the schema's to refuse. A refusal goes back
 *    through `formRefusal`.
 * 3. The service call sits in a `try` whose `catch` hands the error to
 *    `failure`, which rethrows the framework's own control flow before mapping
 *    anything else to a catalogue key.
 * 4. A write ends with `revalidateEverything()`; a create then answers through
 *    `afterCreate`, the one table of where each kind of record goes next.
 */

export interface FormState {
  readonly ok?: boolean;
  readonly errorKey?: string;
  readonly params?: Record<string, string | number>;
  readonly fieldErrors?: Record<string, string>;
}

/**
 * The one answer that carries more than a verdict: a temporary password,
 * handed to the manager once and never stored.
 */
export interface TemporaryPasswordState extends FormState {
  readonly temporaryPassword?: string;
}

/**
 * A console act's answer: a temporary password to show once, or a sentence
 * saying what happened (a link sent, a test mail taken by the relay) by its
 * catalogue key and arguments.
 */
export interface OperatorActState extends TemporaryPasswordState {
  readonly notice?: string;
}

export const OK: FormState = { ok: true };

/**
 * The answer for a failed service call: the form's adapter over
 * `describeFailure` (`@mtm/services`), which decides what the error is — the
 * service's own verdict, a conflict the database will repeat, or something
 * nobody anticipated, logged there as `event` — for a form, a route and the
 * device's queue alike.
 *
 * `redirect()` and `notFound()` are exceptions as far as JavaScript is
 * concerned; they are rethrown first so a `catch` never swallows them.
 *
 * A refusal that names the field it is about — `assertNotInTheFuture` does,
 * for a record with several dates — is placed under that field rather than in
 * the form-level alert, and the field's name is taken out of the arguments the
 * sentence is written with. The rest of the arguments travel in `params`, as
 * they do for an alert.
 *
 * `event` is required and names the action (`fleet.sale.create.failed`): a
 * default shared by twenty-eight actions made a log line that could not say
 * which one had failed.
 */
export function failure(error: unknown, event: string): FormState {
  unstable_rethrow(error);
  const { messageKey, params: described } = describeFailure(error, event);
  const { field, ...params } = described ?? {};
  const withParams = Object.keys(params).length > 0 ? { params } : {};
  if (typeof field === "string") return { fieldErrors: { [field]: messageKey }, ...withParams };
  return { errorKey: messageKey, ...withParams };
}

/**
 * The fields no person types: a hidden id, the mutation id the form mints.
 * A refusal of one is the form's to show — no control would display it beside
 * itself, and a refusal nobody can see is the one outcome a form must never
 * produce.
 */
const UNTYPED_FIELDS = ["id", "clientMutationId", "auditEventId"] as const;

/** The answer for input the domain's schema refused: each key beside its field. */
export function formRefusal(error: ZodError): FormState {
  const fieldErrors = fieldMessageKeys(error);
  let errorKey: string | undefined;
  for (const field of UNTYPED_FIELDS) {
    errorKey ??= fieldErrors[field];
    delete fieldErrors[field];
  }
  return {
    ...(errorKey ? { errorKey } : {}),
    ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
  };
}

/**
 * Everything a write can change, refreshed.
 *
 * Every screen reads the same journal: a sale changes the fleet, the capital,
 * the cashbook, the dashboard and the profitability page at once. Naming pages
 * one action at a time had drifted — creating a sale refreshed the capital
 * while voiding it did not, a profile correction refreshed one scope for one's
 * own account and another for someone else's — so every write refreshes the
 * whole application. Nothing measured the narrower scopes as cheaper.
 */
export function revalidateEverything(): void {
  revalidatePath("/", "layout");
}

// ------------------------------------------------------------ After a create

/**
 * Where a form goes once the record it created is recorded, by kind. Every
 * action that creates something answers through this table, so the choice is
 * made once and read in one place.
 */
const AFTER_CREATE = {
  // Its own page, where what is recorded next about it is: a motorcycle's
  // rider and papers, a driver's ride, a note's photographs.
  motorcycle: { open: motorcycleHref },
  driver: { open: driverHref },
  logEntry: { open: logEntryHref },
  // The count, where the gap it posted is read.
  cashCount: { open: cashCountHref },
  // The list it now sits in: a form page left open after the save would invite
  // a second copy, and the record has nothing more to be told.
  task: { list: "/tasks" },
  account: { list: "/settings/accounts" },
  // The form, acknowledged, emptied and holding a fresh mutation id for the
  // next entry — the way the queued money forms answer, since they must
  // answer offline. A money form is a till: several entries in a row is its
  // ordinary use, and the list is one tap away in the header.
  contribution: { stay: true },
  payout: { stay: true },
  adjustment: { stay: true },
  sale: { stay: true },
} as const satisfies Record<
  string,
  { readonly open: (id: string) => Route } | { readonly list: Route } | { readonly stay: true }
>;

type CreatedKind = keyof typeof AFTER_CREATE;

/** The kinds that open the record they created, and so need its id. */
type OpenedKind = {
  [Kind in CreatedKind]: (typeof AFTER_CREATE)[Kind] extends { open: unknown } ? Kind : never;
}[CreatedKind];

/**
 * The answer to a create: a redirect to where the table says, or `OK` for a
 * form that stays. Called after the `try`, since `redirect` throws.
 */
export function afterCreate(kind: OpenedKind, record: { readonly id: string }): FormState;
export function afterCreate(kind: Exclude<CreatedKind, OpenedKind>): FormState;
export function afterCreate(kind: CreatedKind, record?: { readonly id: string }): FormState {
  const next: {
    readonly open?: (id: string) => Route;
    readonly list?: Route;
    readonly stay?: true;
  } = AFTER_CREATE[kind];
  if (next.open && record) redirect(next.open(record.id));
  if (next.list) redirect(next.list);
  return OK;
}

// ------------------------------------------------------------------- Voids

/**
 * The one factory for a void action: the event its failure is logged under,
 * who may call it, then the service's writer, with the record's id and the
 * reason the schema requires.
 *
 * A contribution's void authorizes with `userForAction`, so a partner can
 * cancel their own; the service still decides whether the one named is theirs.
 */
export function voidEntry(
  event: string,
  authorize: () => Promise<SignedInUser | FormAnswer>,
  write: (input: { id: string; reason: string }, user: SignedInUser) => Promise<unknown>,
): (previous: FormState, formData: FormData) => Promise<FormState> {
  return async (_previous, formData) => {
    const user = await authorize();
    if (isFormAnswer(user)) return user;
    const parsed = voidInputSchema.safeParse({
      id: text(formData, "id"),
      reason: text(formData, "reason"),
    });
    if (!parsed.success) return formRefusal(parsed.error);
    try {
      await write(parsed.data, user);
    } catch (error) {
      return failure(error, event);
    }
    revalidateEverything();
    return OK;
  };
}

import type { MessageNamespace } from "@mtm/platform/i18n";

/**
 * The catalogue namespaces the browser receives.
 *
 * A server component translates on the server and sends the sentence; only a
 * client component needs the catalogue itself, and it needs only the
 * namespaces it reads. The whole catalogue — every settings page, the privacy
 * notice, the notifications, the monthly statement's wording — used to ride in
 * the payload of every page, sign-in included, and be parsed on the phone
 * before anything was interactive.
 *
 * A namespace is here when a client module reads it: binds it with
 * `useTranslations`, names one of its keys, labels one of its enums through
 * `enumLabel` — or when a server answer can carry one of its keys, since a form
 * renders the refusal it receives (`translateMessage`), whatever namespace the
 * service or the schema that refused took it from. `client-namespaces.test.ts`
 * reads the source and fails on a namespace missing from this list, and on one
 * nothing reads any more.
 */
export const CLIENT_NAMESPACES = [
  "app",
  "common",
  "nav",
  "auth",
  "marketing",
  "billing",
  "fleetChoice",
  "invitations",
  "admin",
  "paymentMethod",
  "subscriptionPlan",
  "role",
  "today",
  "shortfallReason",
  "retention",
  "takingsCost",
  "expenseCategory",
  "account",
  "correction",
  "history",
  "field",
  "closing",
  "ledgerKind",
  "motorcycle",
  "motorcycleStatus",
  "standDownReason",
  "dayKind",
  "standDown",
  "motorcycleTerms",
  "workingWeek",
  "paper",
  "paperKind",
  "driverPaperKind",
  "driver",
  "driverStatus",
  "suspension",
  "task",
  "taskRecurrence",
  "expense",
  "contribution",
  "debt",
  "sale",
  "payout",
  "debtType",
  "cashbook",
  "cashCount",
  "sync",
  "notifications",
  "settings",
  "errors",
  "feedback",
  "validation",
  "units",
  "attachment",
  "logbook",
  "logEntryKind",
  "record",
] as const satisfies readonly MessageNamespace[];

type ClientNamespace = (typeof CLIENT_NAMESPACES)[number];

/** The part of a catalogue the browser receives. */
export function clientMessages<Messages extends Record<MessageNamespace, unknown>>(
  messages: Messages,
): Pick<Messages, ClientNamespace> {
  return Object.fromEntries(
    CLIENT_NAMESPACES.map((namespace) => [namespace, messages[namespace]]),
  ) as Pick<Messages, ClientNamespace>;
}

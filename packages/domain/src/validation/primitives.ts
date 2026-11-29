import { z } from "zod";
import { toBusinessDay } from "../calendar/business-day";
import type { RuleBreach } from "../errors";
import { MAX_PLAUSIBLE_AMOUNT } from "../money/amount";

/**
 * What every schema is built from, and the two exits every refusal leaves by.
 *
 * The same schema guides offline entry and checks the request on arrival: data
 * the installed app accepts while offline will be accepted on synchronisation,
 * and data it rejects is rejected immediately rather than queued for nothing.
 *
 * Messages are catalogue keys, never sentences: the client resolves them
 * against the active locale. Where a leaf carries no key of its own — a length
 * the field's own `maxLength` reaches first, a value nobody types by hand —
 * the refusal leaves as `errors.INVALID_INPUT`, which both exits
 * (`fieldMessageKeys` here, `parseQueuedOperation` in `queue.ts`) guarantee.
 * Zod words its own refusals in English, and English on a French screen is a
 * message half the people running this fleet cannot read.
 */

// The ISO check refuses what is not a calendar day, so `toBusinessDay` never
// throws here: it only brands what has already passed.
export const day = z.iso.date({ message: "validation.dateFormat" }).transform(toBusinessDay);

export const amount = z
  .number({ message: "validation.amountRequired" })
  .int("validation.amountInteger")
  .min(0, "validation.amountNonNegative")
  .max(MAX_PLAUSIBLE_AMOUNT, "validation.amountTooLarge");

export const positiveAmount = z
  .number({ message: "validation.amountRequired" })
  .int("validation.amountInteger")
  .positive("validation.amountPositive")
  .max(MAX_PLAUSIBLE_AMOUNT, "validation.amountTooLarge");

/**
 * The two figures a motorcycle's day is measured against.
 *
 * Money, in the same minor units as everything else, under a ceiling of their
 * own: a million a day is already far beyond any motorcycle in this fleet, and
 * a slipped keystroke here does not mistake one day's takings — it resets what
 * every day afterwards is measured against.
 */
export const dailyTargetAmount = positiveAmount.max(1_000_000, "validation.amountTooLarge");
export const maintenanceShareAmount = amount.max(1_000_000, "validation.amountTooLarge");

/**
 * Identifier minted by the client before sending.
 *
 * This is what makes writes idempotent: the device can replay a request as many
 * times as needed without ever creating a duplicate. Without it, a
 * synchronisation interrupted at the wrong moment would record the same day's
 * takings twice.
 */
export const clientMutationId = z.uuid({ message: "validation.syncIdInvalid" });

/**
 * A record named by its id alone: a one-tap act on it, or an account put out
 * of service and back.
 */
export const idInputSchema = z.object({ id: z.uuid() });

/**
 * A box ticked to say "I know this cannot be undone".
 *
 * A browser sends a ticked box as `on` and an unticked one not at all; the
 * form reader turns that into a boolean, and anything but `true` is refused
 * here rather than trusted to a submit button held shut.
 */
export const acknowledgement = z.literal(true, { message: "common.requiredField" });

/**
 * A line somebody types: a make, a plate, a supplier, the reason for a void.
 *
 * Emptiness is the refusal a person actually meets, and it arrives in two
 * shapes: a field holding nothing but spaces reaches the server as `""`, and
 * the form reader turns that into `null` before the schema ever sees a string.
 * Both are the same mistake to whoever typed it, so both carry the same key.
 * The length is keyed too: the browser's `maxLength` holds the forms, but the
 * sync endpoint takes whatever a device queued, under whichever release.
 */
export const shortText = z
  .string({ message: "common.requiredField" })
  .trim()
  .min(1, "common.requiredField")
  .max(200, "validation.textTooLong");

export const longText = z
  .string({ message: "common.requiredField" })
  .trim()
  .max(2000, "validation.textTooLong");

/**
 * A rule the domain states once, applied by a schema: each breach becomes an
 * issue on the field it is about.
 *
 * The rule lives in its feature module, beside the writer that refuses on the
 * first breach; the schema only files what it returns, so the form, the queue
 * and the writer cannot drift apart. `fields` renames a rule's field to the
 * name the schema gives it (`maintenanceShare` is `defaultMaintenanceShare` on
 * the settings form).
 */
export function addBreaches(
  ctx: z.RefinementCtx,
  breaches: readonly RuleBreach[],
  fields: Readonly<Record<string, string>> = {},
): void {
  for (const breach of breaches) {
    ctx.addIssue({
      code: "custom",
      path: [fields[breach.field] ?? breach.field],
      message: breach.messageKey,
    });
  }
}

// ------------------------------------------------------ The way out

/** A catalogue key, as opposed to one of Zod's own English sentences. */
const CATALOGUE_KEY = /^[a-z]\w*(\.\w+)+$/i;

/**
 * Whether a message may be shown to a person.
 *
 * Everything that leaves these schemas travels as a key the client looks up in
 * the reader's own language. A leaf with no message of its own is worded by
 * Zod, in English, and both exits ask this before passing one on.
 */
export function isCatalogueKey(message: string): boolean {
  return CATALOGUE_KEY.test(message);
}

/** What a refusal says when no key of its own can be shown in place of it. */
export const GENERIC_REFUSAL = "errors.INVALID_INPUT";

/**
 * Collapses Zod issues into one catalogue key per field.
 *
 * One exit of the schemas, and held to the same rule as the other: the first
 * refusal a field carries becomes its message, and a refusal Zod worded itself
 * becomes the generic one instead. A form renders what it is handed, so a
 * sentence passed through here would appear in English on a French screen.
 */
export function fieldMessageKeys(error: z.ZodError): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.join(".") || "_";
    keys[field] ??= isCatalogueKey(issue.message) ? issue.message : GENERIC_REFUSAL;
  }
  return keys;
}

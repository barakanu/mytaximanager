import "server-only";

import { type CurrencyTerms, foreignCurrencyOf, readMajorInput } from "@mtm/domain";
import { operatingTerms } from "@mtm/services";

/**
 * Reading a form's fields into the values its schema is handed.
 *
 * A reader turns what the browser sent — every field a string, a checkbox
 * `on` or absent — into the value the field holds: text trimmed to nothing
 * when blank, a whole number, a boolean, an amount in minor units. Whether
 * that value is acceptable is the domain schema's to say, never a reader's:
 * an id, a mutation id, a reason, an acknowledgement are checked there, so a
 * refusal comes back from one place with its key beside its field.
 */

/** A trimmed field, or `null` when it was left empty or is not text. */
export function text(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * A field exactly as typed, empty when absent — for passwords, where spaces are
 * part of the secret and "required" is the schema's to say.
 */
export function raw(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export function integer(formData: FormData, key: string): number | null {
  const value = text(formData, key);
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * Every value a repeated field carries, trimmed, blanks left out: the hidden
 * ids a form lists — the tasks a leaving closes, the advances it names.
 */
export function every(formData: FormData, key: string): string[] {
  return formData
    .getAll(key)
    .flatMap((value) => (typeof value === "string" && value.trim() !== "" ? [value.trim()] : []));
}

/** A ticked checkbox. Browsers send `on` for a checkbox with no `value`. */
export function checked(formData: FormData, key: string): boolean {
  return formData.get(key) === "on";
}

/**
 * Which currency an amount field is typed in: the operation's own, or the
 * foreign one it is pegged to (a partner's transfer from abroad).
 */
type AmountCurrency = "operating" | "foreign";

/**
 * The amounts a form carries, in minor units — `null` for one left empty —
 * or the refusal of every figure that is not one.
 *
 * Form fields are major units; the ledger stores minor units. A nonsense
 * figure used to come back as `NaN`, which the schema then refused in English
 * and the screen showed as a generic invalid input. The key `readMajorInput`
 * chose — a fraction where the currency has none, a figure past the ceiling —
 * is what the field says instead, and each refused field says its own.
 *
 * A foreign amount reads as `null` when the operation is pegged to nothing.
 * Both currencies are the fleet's stored terms, read for the action (a
 * currency changes only while no amount exists, and the form it came from was
 * drawn in the same one); a test names others.
 */
export async function amounts<const Field extends string>(
  formData: FormData,
  fields: Readonly<Record<Field, AmountCurrency>>,
  given?: Readonly<Record<AmountCurrency, CurrencyTerms | null>>,
): Promise<
  | { readonly values: Readonly<Record<Field, number | null>> }
  | { readonly refusal: { readonly fieldErrors: Record<string, string> } }
> {
  const currencies = given ?? (await storedCurrencies());
  const values: Record<string, number | null> = {};
  const fieldErrors: Record<string, string> = {};
  for (const [field, currency] of Object.entries<AmountCurrency>(fields)) {
    const typed = text(formData, field);
    const typedIn = currencies[currency];
    if (typed === null || typedIn === null) {
      values[field] = null;
      continue;
    }
    const reading = readMajorInput(typed, typedIn);
    if (reading.ok) values[field] = reading.minorUnits;
    else fieldErrors[field] = reading.messageKey;
  }
  if (Object.keys(fieldErrors).length > 0) return { refusal: { fieldErrors } };
  return { values: values as Record<Field, number | null> };
}

/** The fleet's two currencies, as its stored terms hold them. */
async function storedCurrencies(): Promise<Readonly<Record<AmountCurrency, CurrencyTerms | null>>> {
  const terms = await operatingTerms();
  return { operating: terms.currency, foreign: foreignCurrencyOf(terms) };
}

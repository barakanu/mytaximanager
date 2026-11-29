/**
 * Turning a catalogue key and its arguments into a sentence.
 *
 * The server answers with keys, never sentences, and sometimes an argument is a
 * key too: `errors.NOT_FOUND` reads "{what} introuvable", and `what` arrives as
 * `expense.one` so each reader's catalogue can name the thing in their own
 * language. Every place that shows a server's answer goes through here, so none
 * of them forgets to translate the argument and prints "expense.one introuvable".
 */

import {
  MAX_MINOR_UNIT_EXPONENT,
  PASSWORD_MIN_LENGTH,
  PIN_MAX_DIGITS,
  PIN_MIN_DIGITS,
  businessDayOrNull,
  businessDayToDate,
  formatMoney,
} from "@mtm/domain";
import { DATE_TIME_FORMATS } from "@mtm/platform/i18n";
import { fleetTerms } from "@/lib/fleet-terms";

type Params = Readonly<Record<string, string | number>>;

/** Arguments that are themselves catalogue keys. */
const KEYED_ARGUMENTS = ["what"] as const;

/**
 * Arguments that are amounts in minor units.
 *
 * The server sends the number — it does not know who is reading — and a bare
 * `6000` in "exceeds the 6000 still owed" leaves the reader guessing at the
 * currency and, with a two-decimal currency, off by a factor of a hundred.
 */
const MONEY_ARGUMENTS = ["amount", "outstanding", "target"] as const;

/** Arguments that are business days, sent as `YYYY-MM-DD`. */
const DAY_ARGUMENTS = ["day"] as const;

/**
 * The refusals whose sentence names a rule's number.
 *
 * A schema refuses a short password with the key alone — Zod carries no
 * arguments through `fieldMessageKeys` — and the catalogue no longer spells
 * "10 caractères": the number is the rule's, read here from the domain, so a
 * rule changed in one place changes the sentence with it.
 */
export const RULE_ARGUMENTS: Readonly<Record<string, Params>> = {
  "validation.passwordTooShort": { passwordMinLength: PASSWORD_MIN_LENGTH },
  "validation.pinFormat": { pinMinDigits: PIN_MIN_DIGITS, pinMaxDigits: PIN_MAX_DIGITS },
  "validation.minorUnitExponent": { maxDecimals: MAX_MINOR_UNIT_EXPONENT },
};

/** The loosest shape of a next-intl translator, which both hooks satisfy. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The sentence for a server's answer.
 *
 * With `locale`, amounts and days in the arguments are written the way that
 * reader writes them — the amounts in the fleet's currency as the page was
 * handed it (`fleetTerms`). Without it they are left as they came.
 */
export function translateMessage(
  t: unknown,
  key: string,
  params?: Params,
  locale?: string,
): string {
  const translate = t as Translate;
  const ruled = RULE_ARGUMENTS[key];
  if (!params && !ruled) return translate(key);
  const values: Record<string, string | number> = { ...ruled, ...params };
  for (const name of KEYED_ARGUMENTS) {
    const value = values[name];
    if (typeof value === "string") values[name] = translate(value);
  }
  if (locale) {
    for (const name of MONEY_ARGUMENTS) {
      const value = values[name];
      if (typeof value === "number") {
        values[name] = formatMoney(value, fleetTerms().currency, locale);
      }
    }
    for (const name of DAY_ARGUMENTS) {
      const day = businessDayOrNull(values[name]);
      if (day) {
        // No React tree here to ask for a formatter, so the shape is read
        // off the shared table directly — the same one the screens name.
        values[name] = new Intl.DateTimeFormat(locale, DATE_TIME_FORMATS.dayLong).format(
          businessDayToDate(day),
        );
      }
    }
  }
  return translate(key, values);
}

/**
 * The sentence one field's refusal reads as, or nothing when it carries none.
 *
 * Every message `fieldMessageKeys` hands back is a catalogue key, so a field
 * can show the refusal it actually met instead of the one key its form happened
 * to name. A form that writes its own key renders the wrong sentence as soon as
 * the schema grows a second refusal for that field — a figure past the plausible
 * ceiling reading "the amount cannot be negative" — and a form that binds no
 * error at all renders nothing, which is the failure this application must never
 * produce.
 *
 * With `params` and `locale`, a refusal that carries arguments — the fleet's
 * current day, for a date it has not reached — is written out with them, the
 * way the form-level alert writes its own.
 */
export function fieldMessage(
  t: unknown,
  errors: Record<string, string>,
  field: string,
  params?: Params,
  locale?: string,
): string | undefined {
  const key = errors[field];
  return key === undefined ? undefined : translateMessage(t, key, params, locale);
}

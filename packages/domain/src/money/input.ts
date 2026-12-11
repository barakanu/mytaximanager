import { DomainRefusal } from "../errors";
import { type CurrencyTerms, fromMajorDigits } from "./amount";

/**
 * Reads a figure typed by a person: spaces as thousands separators, comma or
 * point as the decimal mark. The value is in *major* units — what they see on
 * a banknote — and is stored as minor units.
 *
 * A currency with no subunit takes no decimal mark at all. `800,000` is eight
 * hundred to a French reader and eight hundred thousand to an English one, and
 * a franc has no fraction, so neither reading is guessed at: the figure is
 * refused and the person retypes it.
 */
function parseMajorInput(raw: string, currency: CurrencyTerms): number {
  // `\s` covers the no-break and narrow no-break spaces a locale groups with.
  const normalised = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (normalised === "") {
    throw new DomainRefusal("validation.amountRequired", "Amount is required");
  }
  // The shape is judged from the digits typed, not from the rounded value: a
  // fraction that happens to round to zero is still a fraction. This also shuts
  // out the forms `Number` accepts but nobody writes on a receipt — `1e3`,
  // `0x10`, `+5`, `.5`, `80.`. The leading `-` is allowed through on purpose,
  // so a negative figure still reaches `assertAmount` and is refused as the
  // negative figure it is rather than as a typing mistake.
  const exponent = currency.minorUnitExponent;
  const shape = exponent === 0 ? /^-?\d+$/ : new RegExp(`^-?\\d+(?:\\.\\d{1,${exponent}})?$`);
  if (!shape.test(normalised)) {
    throw new DomainRefusal(
      "validation.amountInteger",
      `Not an amount in ${currency.code}: ${raw}`,
    );
  }
  return fromMajorDigits(normalised, currency);
}

/** A figure somebody typed, read: the amount, or why it is not one. */
export type AmountReading =
  | { readonly ok: true; readonly minorUnits: number }
  | { readonly ok: false; readonly messageKey: string };

/**
 * A typed figure read, with the refusal handed back rather than thrown.
 *
 * A form has the field the figure was typed in to put the reason in, and the
 * reason is the only thing that tells the person what to retype — "eight
 * hundred thousand francs is implausible" and "a franc has no fraction" are
 * not the same correction. A boundary that reads something typed uses this,
 * so the key the reading refuses with reaches the field rather than being
 * swallowed by a `catch` and reported back as a missing amount.
 */
export function readMajorInput(raw: string, currency: CurrencyTerms): AmountReading {
  try {
    return { ok: true, minorUnits: parseMajorInput(raw, currency) };
  } catch (error) {
    // Only a rule's refusal is an answer for a person. Anything else is a bug,
    // and a bug shown as a typing mistake is a bug nobody reports.
    if (error instanceof DomainRefusal) return { ok: false, messageKey: error.messageKey };
    throw error;
  }
}

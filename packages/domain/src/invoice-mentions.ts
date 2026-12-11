import type { VatRegime } from "./pricing";

/**
 * The small print at the foot of a subscription invoice, and which seller
 * gets which.
 *
 * The mentions an invoice must carry are a matter of the seller's own law,
 * which this software does not know. It knows one set, the French one — the
 * VAT clause of the regime, no discount for early payment, late-payment
 * penalties and the fixed recovery fee — and prints it only for a seller that
 * names itself French: a SIRET as its registration number, or a French VAT
 * number. Every other seller gets neutral mentions that say what the invoice
 * shows and cite no statute. Nothing here decides what a seller owes its
 * customers; the operator's own adviser does.
 */

/** Which mentions an invoice carries. */
export type InvoiceMentions = "french" | "neutral";

/** Points added to the legal interest rate in the French late-payment mention. */
const FRENCH_LATE_PAYMENT_POINTS = 10;
/** The fixed recovery fee of the French mention, in euros. */
const FRENCH_RECOVERY_FEE_EUROS = 40;

/** Whether the digits pass the Luhn check: every second one from the right doubled. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let fromRight = 0; fromRight < digits.length; fromRight += 1) {
    const digit = Number(digits[digits.length - 1 - fromRight]);
    const weighed = fromRight % 2 === 1 ? digit * 2 : digit;
    sum += weighed > 9 ? weighed - 9 : weighed;
  }
  return sum % 10 === 0;
}

/**
 * Whether a registration number is a SIRET, the number a French establishment
 * is registered under: fourteen digits, however they are spaced, that pass the
 * Luhn check as a whole and over the nine-digit SIREN they start with. An
 * RCCM number, a tax identifier of another length or free text is some other
 * register's.
 */
export function isSiret(value: string | null): boolean {
  const digits = (value ?? "").replace(/\s/g, "");
  return /^\d{14}$/.test(digits) && passesLuhn(digits) && passesLuhn(digits.slice(0, 9));
}

/** Whether a VAT number is a French one: `FR`, a two-character key and the nine-digit SIREN. */
function isFrenchVatNumber(value: string | null): boolean {
  return /^FR[0-9A-Z]{2}\d{9}$/.test((value ?? "").replace(/[\s.]/g, "").toUpperCase());
}

/**
 * The mentions a seller's invoices carry: the French ones when its registration
 * number is a SIRET or its VAT number is French, neutral ones otherwise — an
 * empty profile included.
 */
export function invoiceMentionsOf(seller: {
  readonly siret: string | null;
  readonly vatNumber: string | null;
}): InvoiceMentions {
  return isSiret(seller.siret) || isFrenchVatNumber(seller.vatNumber) ? "french" : "neutral";
}

/** One line of an invoice's small print, for the catalogue to word. */
export type InvoiceClause =
  | { readonly kind: "frenchVatFranchise" }
  | { readonly kind: "frenchVatExport" }
  | { readonly kind: "frenchVatStandard" }
  | { readonly kind: "noEarlyPaymentDiscount" }
  | { readonly kind: "latePaymentPenalties"; readonly points: number }
  | { readonly kind: "recoveryFee"; readonly euros: number }
  | { readonly kind: "noVatCharged" }
  | { readonly kind: "vatAtRateShown" };

const FRENCH_VAT_CLAUSE: Readonly<Record<VatRegime, InvoiceClause>> = {
  franchise: { kind: "frenchVatFranchise" },
  export: { kind: "frenchVatExport" },
  standard: { kind: "frenchVatStandard" },
};

/**
 * The lines an invoice prints under its totals, in reading order.
 *
 * French mentions: the VAT clause of the regime, then the three payment
 * mentions. Neutral mentions: one line saying whether the totals above hold
 * VAT, and nothing about late payment — the invoice is issued once paid.
 */
export function invoiceClauses(issuer: {
  readonly mentions: InvoiceMentions;
  readonly vatRegime: VatRegime;
}): readonly InvoiceClause[] {
  if (issuer.mentions === "french") {
    return [
      FRENCH_VAT_CLAUSE[issuer.vatRegime],
      { kind: "noEarlyPaymentDiscount" },
      { kind: "latePaymentPenalties", points: FRENCH_LATE_PAYMENT_POINTS },
      { kind: "recoveryFee", euros: FRENCH_RECOVERY_FEE_EUROS },
    ];
  }
  return [{ kind: issuer.vatRegime === "standard" ? "vatAtRateShown" : "noVatCharged" }];
}

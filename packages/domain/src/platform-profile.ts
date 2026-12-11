import { type InvoiceMentions, invoiceMentionsOf } from "./invoice-mentions";
import type { VatRegime } from "./pricing";

/**
 * How the platform is paid, reached and named: what its operator writes in the
 * console, read by every fleet's billing page, the help and the terms.
 *
 * One row, edited in place. Nothing here is a secret — every fleet reads it —
 * but none of it is the product's either, so it lives in the database rather
 * than in the code: a mobile-money number or an address is not committed.
 * Every field is optional; a screen whose field is empty says whom to ask.
 */
export interface PlatformProfile {
  /** One mobile-money account per line: "Orange Money · +225 … · Name". */
  readonly paymentMobileMoney: string | null;
  readonly paymentIban: string | null;
  readonly paymentAccountName: string | null;
  /** Anything else a payer should know, as the operator wrote it. */
  readonly paymentInstructions: string | null;
  readonly supportEmail: string | null;
  /** A number in international form, as the operator wrote it. */
  readonly supportWhatsapp: string | null;
  /** Where the platform tells its operator about signups and declared payments. */
  readonly notifyEmail: string | null;
  readonly legalName: string | null;
  readonly legalAddress: string | null;
  readonly legalEmail: string | null;
  readonly legalForm: string | null;
  /**
   * The seller's registration number in whichever register holds it. The
   * column is named after the French one; a SIRET here is also what makes
   * invoices carry the French mentions (`invoiceMentionsOf`).
   */
  readonly legalSiret: string | null;
  readonly legalRcs: string | null;
  readonly legalVatNumber: string | null;
  readonly vatRegime: VatRegime;
  /** Used only under the standard regime. */
  readonly vatRatePercent: number;
}

/** A platform nobody has described yet. */
export const EMPTY_PLATFORM_PROFILE: PlatformProfile = {
  paymentMobileMoney: null,
  paymentIban: null,
  paymentAccountName: null,
  paymentInstructions: null,
  supportEmail: null,
  supportWhatsapp: null,
  notifyEmail: null,
  legalName: null,
  legalAddress: null,
  legalEmail: null,
  legalForm: null,
  legalSiret: null,
  legalRcs: null,
  legalVatNumber: null,
  vatRegime: "export",
  vatRatePercent: 20,
};

export interface PaymentChannels {
  /** One line per mobile-money account. */
  readonly mobileMoney: readonly string[];
  readonly iban: string | null;
  readonly accountName: string | null;
  readonly instructions: string | null;
}

/** How a fleet pays: the mobile-money lines, the bank account and the rest. */
export function paymentChannelsOf(profile: PlatformProfile): PaymentChannels {
  return {
    mobileMoney: (profile.paymentMobileMoney ?? "")
      .split(/\n|\|/)
      .map((line) => line.trim())
      .filter(Boolean),
    iban: profile.paymentIban,
    accountName: profile.paymentAccountName,
    instructions: profile.paymentInstructions,
  };
}

export interface SupportContact {
  readonly email: string | null;
  /** The number as written, for reading. */
  readonly whatsapp: string | null;
  /** A link that opens a conversation, digits only. */
  readonly whatsappHref: string | null;
}

/** Where a customer asks for help: the support address, else the legal one. */
export function supportContactOf(profile: PlatformProfile): SupportContact {
  const digits = profile.supportWhatsapp?.replace(/[^\d]/g, "") ?? "";
  return {
    email: profile.supportEmail ?? profile.legalEmail,
    whatsapp: profile.supportWhatsapp,
    whatsappHref: digits ? `https://wa.me/${digits}` : null,
  };
}

/** Who runs the platform, as the terms and the privacy notice name them. */
export function legalIdentityOf(profile: PlatformProfile): {
  readonly operator: string | null;
  readonly email: string | null;
  readonly address: string | null;
  readonly complete: boolean;
} {
  const email = profile.legalEmail ?? profile.supportEmail;
  return {
    operator: profile.legalName,
    email,
    address: profile.legalAddress,
    complete: Boolean(profile.legalName && email && profile.legalAddress),
  };
}

/** Seller fields for a paid subscription invoice. */
export interface InvoiceIssuer {
  readonly name: string | null;
  readonly address: string | null;
  readonly email: string | null;
  readonly form: string | null;
  readonly siret: string | null;
  readonly rcs: string | null;
  readonly vatNumber: string | null;
  readonly vatRegime: VatRegime;
  readonly vatRatePercent: number;
  /** Which small print the invoice carries: the French mentions, or neutral ones. */
  readonly mentions: InvoiceMentions;
}

/**
 * The seller block a paid invoice prints, the VAT that splits its gross, and
 * the mentions its registration and VAT numbers call for.
 */
export function invoiceIssuerOf(profile: PlatformProfile): InvoiceIssuer {
  const identity = legalIdentityOf(profile);
  return {
    name: identity.operator,
    address: identity.address,
    email: identity.email,
    form: profile.legalForm,
    siret: profile.legalSiret,
    rcs: profile.legalRcs,
    vatNumber: profile.legalVatNumber,
    vatRegime: profile.vatRegime,
    vatRatePercent: profile.vatRegime === "standard" ? profile.vatRatePercent : 0,
    mentions: invoiceMentionsOf({ siret: profile.legalSiret, vatNumber: profile.legalVatNumber }),
  };
}

/** Where the platform tells its operator about its events: the notify address, else the legal one. */
export function operatorNotifyAddressOf(profile: PlatformProfile): string | null {
  return profile.notifyEmail ?? profile.legalEmail;
}

/** What a fleet still cannot find on the platform's pages, one word each. */
export type ReadinessGap = "payment" | "support" | "legal" | "notify";

/**
 * What stands between this platform and its first sale: a way to pay, a way to
 * reach someone, a seller the terms and invoices can name, an address the
 * platform tells its operator at. Empty when nothing does.
 */
export function readinessGaps(profile: PlatformProfile): readonly ReadinessGap[] {
  const gaps: ReadinessGap[] = [];
  const channels = paymentChannelsOf(profile);
  if (channels.mobileMoney.length === 0 && channels.iban === null) gaps.push("payment");
  const support = supportContactOf(profile);
  if (support.email === null && support.whatsappHref === null) gaps.push("support");
  if (!legalIdentityOf(profile).complete) gaps.push("legal");
  if (operatorNotifyAddressOf(profile) === null) gaps.push("notify");
  return gaps;
}

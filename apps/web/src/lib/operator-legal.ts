import "server-only";

import { type InvoiceIssuer, invoiceIssuerOf, legalIdentityOf } from "@mtm/domain";
import { platformProfile } from "@mtm/services";

/**
 * Who runs the platform, for the terms, the privacy notice and the invoices:
 * what the operator wrote in the console. Until a name, an address and an
 * address to write to are there, the terms keep their provisional note.
 */
export async function operatorLegalIdentity(): Promise<ReturnType<typeof legalIdentityOf>> {
  return legalIdentityOf(await platformProfile());
}

/** Seller block for a paid subscription invoice, and the VAT that splits it. */
export async function invoiceIssuer(): Promise<InvoiceIssuer> {
  return invoiceIssuerOf(await platformProfile());
}

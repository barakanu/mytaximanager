import "server-only";

import { type InvoiceIssuer, invoiceIssuerOf, legalIdentityOf } from "@mtm/domain";
import { platformProfile } from "@mtm/services";
import { backupRetentionDays, legalTextsReviewed } from "@mtm/services/environment";

/**
 * Who runs the platform, for the terms, the privacy notice and the invoices:
 * what the operator wrote in the console. Until a name, an address and an
 * address to write to are there, the terms keep their provisional note.
 */
export async function operatorLegalIdentity(): Promise<ReturnType<typeof legalIdentityOf>> {
  return legalIdentityOf(await platformProfile());
}

/**
 * Whether the terms and the privacy notice this deployment serves are still
 * the template shipped with the software. They are until the operator sets
 * `MTM_LEGAL_TEXTS_REVIEWED=1`, its own word that it had them reviewed and
 * adapted for its service; both pages say so at their top meanwhile.
 */
export function legalTextsAreTemplate(): boolean {
  return !legalTextsReviewed();
}

/**
 * For how many days this deployment keeps a backup, which the privacy notice
 * quotes: data erased in the application can remain in the backups that long.
 */
export function backupRetentionDaysForNotice(): number {
  return backupRetentionDays();
}

/** Seller block for a paid subscription invoice, and the VAT that splits it. */
export async function invoiceIssuer(): Promise<InvoiceIssuer> {
  return invoiceIssuerOf(await platformProfile());
}

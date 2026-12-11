/**
 * What the terms and the privacy notice read from the deployment.
 *
 * Both texts are templates in the message catalogues: they describe what the
 * software does, and no lawyer read them for any particular service or
 * country. A deployment serves them with a notice saying so until its operator
 * sets `MTM_LEGAL_TEXTS_REVIEWED=1`, which is the operator's own statement
 * that it had them reviewed and adapted. The software cannot check that
 * statement and does not try to.
 *
 * The privacy notice also quotes one figure the operator sets: how long the
 * backup service keeps a dump (`BACKUP_RETENTION_DAYS`), which is how long
 * erased data can outlive its erasure. Compose hands the application the value
 * it hands the backup service, so the notice cannot drift from the setting.
 *
 * The rules themselves are in `production-env.ts`, which judges the host's
 * `.env` before anything starts. A malformed value stops the process here,
 * with the variable's name, instead of being read as some other answer.
 */

import { backupRetentionDaysOf, legalTextsAttestation } from "./production-env";

type Environment = Readonly<Record<string, string | undefined>>;

export function legalTextsReviewed(environment: Environment = process.env): boolean {
  const attestation = legalTextsAttestation(environment.MTM_LEGAL_TEXTS_REVIEWED);
  if (attestation === "malformed") {
    throw new Error(
      "MTM_LEGAL_TEXTS_REVIEWED must be 1, once the terms and the privacy notice have been " +
        "reviewed and adapted for this service, or left unset.",
    );
  }
  return attestation === "attested";
}

/** For how many days a backup is kept, as the backup service counts them. */
export function backupRetentionDays(environment: Environment = process.env): number {
  const days = backupRetentionDaysOf(environment.BACKUP_RETENTION_DAYS);
  if (days === null) {
    throw new Error("BACKUP_RETENTION_DAYS must be a whole number of days, 1 or more.");
  }
  return days;
}

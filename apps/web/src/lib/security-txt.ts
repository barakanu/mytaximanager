/**
 * The body of `/.well-known/security.txt` (RFC 9116).
 *
 * `Contact` is the deployment's own reporting address, `Canonical` the address
 * the file is served at. `Policy` is this software's security policy, which
 * lives in its repository and not on the deployment: the application serves
 * no `/SECURITY.md`. `Expires` is computed when the file is read, so it never
 * lapses on a deployment nobody rebuilt.
 */

/** The security policy of the software: `SECURITY.md` in its repository. */
const POLICY_URL = "https://github.com/barakanu/mytaximanager/blob/main/SECURITY.md";

/** What a reader is told when the deployment's origin or contact is not set. */
const PLACEHOLDER_ORIGIN = "https://www.example.com";
const PLACEHOLDER_CONTACT = "mailto:security-reports@example.com";

/**
 * How far ahead `Expires` is set. RFC 9116 recommends less than a year, to
 * keep the file from going stale; 364 days is under one in a leap year too.
 */
const EXPIRES_AFTER_DAYS = 364;
const DAY_MS = 86_400_000;

/**
 * When the file read at `now` expires: the start of the UTC day 364 days
 * ahead, so every read of one day carries the same instant.
 */
export function securityTxtExpiry(now: Date): Date {
  const startOfDay = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return new Date(startOfDay + EXPIRES_AFTER_DAYS * DAY_MS);
}

export function securityTxt(input: {
  /** The deployment's public address (`APP_URL`). */
  readonly appUrl: string | undefined;
  /** The reporting address (`MTM_SECURITY_CONTACT`): a `mailto:` or `https:` URI. */
  readonly contact: string | undefined;
  readonly now: Date;
}): string {
  let origin = PLACEHOLDER_ORIGIN;
  try {
    if (input.appUrl) origin = new URL(input.appUrl).origin;
  } catch {
    // An unreadable APP_URL keeps the placeholder; a deployment refuses to start on one.
  }
  return [
    "# https://www.rfc-editor.org/rfc/rfc9116",
    `Contact: ${input.contact?.trim() || PLACEHOLDER_CONTACT}`,
    "Preferred-Languages: en, fr",
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${POLICY_URL}`,
    `Expires: ${securityTxtExpiry(input.now).toISOString()}`,
    "",
  ].join("\n");
}

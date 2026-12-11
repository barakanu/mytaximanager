/**
 * How strong each credential must be, and how long each one lasts.
 *
 * Each number is written once, here: the schema that refuses a short password,
 * the service that expires a session and the sentence that tells a person the
 * rule all read the same constant. The catalogue used to spell "10 caractères"
 * and "72 heures" beside the code that decided them, and nothing held the two
 * together.
 */

/** The fewest characters a password somebody chooses may have. */
export const PASSWORD_MIN_LENGTH = 10;

/** An unlock code is at least this many digits… */
export const PIN_MIN_DIGITS = 4;

/** …and at most this many. */
export const PIN_MAX_DIGITS = 8;

/**
 * An unlock code's digits as a pattern: the schema anchors it, and the input's
 * own `pattern` attribute, which the browser anchors itself, takes it as is.
 */
export const PIN_PATTERN = `\\d{${PIN_MIN_DIGITS},${PIN_MAX_DIGITS}}`;

/**
 * How long a password typed again for an irreversible act covers further ones
 * on the same session: long enough to open two accounts in a row, short enough
 * that a phone put down afterwards is not still vouched for.
 */
export const REAUTH_WINDOW_MINUTES = 5;

/**
 * How long a temporary password opens its account: long enough to reach a
 * partner abroad over a weekend, short enough that one written on a note and
 * forgotten stops being a key.
 */
export const TEMPORARY_PASSWORD_LIFETIME_HOURS = 72;

/**
 * How long a session lasts after it is opened.
 *
 * Thirty days: long enough for a phone that is often offline, short enough
 * that a stolen cookie is not a season-long key. WebAuthn MFA and the
 * five-minute reauth window narrow what that cookie can do alone.
 */
export const SESSION_LIFETIME_DAYS = 30;

/**
 * How long a trusted device may unlock with the PIN alone after a second
 * factor last vouched for it.
 *
 * Fourteen days: the morning unlock stays PIN-only on a phone that was
 * MFA-signed recently, and a lost phone left unlocked cannot skip MFA forever.
 */
export const TRUSTED_DEVICE_MFA_DAYS = 14;

/**
 * How long a link sent to choose a new password works: an hour is time to
 * open the mail on the same phone, and short enough that an old message in a
 * shared inbox is not a key.
 */
export const PASSWORD_RESET_LIFETIME_MINUTES = 60;

/**
 * How long an invitation link a manager hands out works: a week reaches a
 * partner abroad, and a link forwarded too far stops opening the fleet.
 */
export const INVITATION_LIFETIME_DAYS = 7;

/**
 * How long a link sent to prove an address works: a week reaches a mailbox
 * that is opened from another phone, and an old message stops proving it.
 */
export const EMAIL_VERIFY_LIFETIME_DAYS = 7;

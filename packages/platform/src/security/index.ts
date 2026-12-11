/**
 * Security primitives.
 *
 * Separate from the business rules on purpose: hashing a secret is not a fact
 * about motorcycles. Nothing here depends on anything but Node and the
 * domain's error factories — a refusal is an `AppError` like any other.
 *
 * Named exports only, and only what another package uses. Two entry points
 * stand apart from this one: `@mtm/platform/security/cookie-security`, which build
 * configuration reads, and `@mtm/platform/security/production-env`, the host `.env`
 * contract that tooling loads by path.
 */

export {
  assertSecretConfiguration,
  decoyDigest,
  hashSecret,
  needsRehash,
  verifySecret,
} from "./secrets";
export { BreachedPasswordCheckFailed, passwordIsBreached } from "./breached-passwords";
export { guardedFetch, httpEgressAllowlist } from "./egress";
export { createOpaqueToken, digestOpaqueToken } from "./tokens";
export {
  type RateLimitVerdict,
  SIGN_IN_ACCOUNT_MAX_ATTEMPTS,
  SIGN_IN_IP_MAX_ATTEMPTS,
  SIGN_IN_MAX_ATTEMPTS,
  SIGN_IN_WINDOW_MS,
  accountThrottleIdentity,
  combineVerdicts,
  deviceThrottleIdentity,
  hashSignInClientAddress,
  hashSignInIdentity,
  hashSignInSource,
  reauthThrottleIdentity,
  sourceKeyPrefix,
  typedThrottleIdentity,
  verdictForReservation,
} from "./rate-limit";
export { clientAddressFromForwardedFor, parseTrustedProxyHops } from "./client-address";
export {
  admitCredentialCheck,
  exhaustCredentialAdmissionForTests,
  resetCredentialAdmissionForTests,
} from "./admission";
export {
  TEMPORARY_PASSWORD_LIFETIME_MS,
  generateTemporaryPassword,
  temporaryPasswordExpiry,
  temporaryPasswordHasExpired,
} from "./temporary-password";
export { refuseForeignSecrets } from "./foreign-secrets";
export { refuseInsecureProduction } from "./insecure-production";
export { backupRetentionDays, legalTextsReviewed } from "./legal-texts";
export {
  encodeTotpSecretBase32,
  generateTotpSecret,
  totpAuthUri,
  totpCodeAt,
  verifyTotpCode,
} from "./totp";

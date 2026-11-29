/**
 * Opaque bearer tokens: the ones handed to a browser and stored digested.
 *
 * A session cookie and a trusted-device marker are the same thing twice: a
 * string the server minted, that the browser sends back, and that the server
 * looks up. Both are made and stored here, together, because the two halves
 * only hold up as a pair — a plain SHA-256 is sound for a token precisely
 * because the token is thirty-two bytes of CSPRNG output, with nothing to
 * guess and nothing to precompute. There is no work factor to raise, and a
 * slow hash on a lookup would buy nothing and cost every request.
 *
 * This is deliberately not in `secrets.ts`. Everything in that module is slow,
 * salted and parameterised, because everything in it is a secret a person
 * chose. Anything a person typed goes through `hashSecret`, never through
 * here.
 */

import { createHash, randomBytes } from "node:crypto";

const TOKEN_BYTES = 32;

/** A fresh token to hand to a browser: opaque, structureless, unguessable. */
export function createOpaqueToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/**
 * The digest stored in place of the token, so a leaked table unlocks nothing.
 *
 * Deterministic and unsalted, which is what makes the lookup a single indexed
 * read rather than a scan over every row.
 */
export function digestOpaqueToken(token: string): string {
  // CodeQL reads a path from `setPin` to here and calls this a password hashed
  // with a fast digest. It is not: `setPin` takes both a PIN and a token, sends
  // the PIN through `hashSecret` (scrypt, salted, parameterised) and only the
  // token it minted a line earlier through this function. Nothing a person
  // chose ever reaches it, which is the whole reason this module is not
  // `secrets.ts`. Silenced here rather than in the workflow, so the reason sits
  // next to the code it excuses — and so it has to be re-argued if the day
  // comes that something typed does reach this line.
  return createHash("sha256").update(token).digest("base64url"); // codeql[js/insufficient-password-hash]
}

/**
 * The password the end-to-end suite signs in with.
 *
 * A checkout's `SEED_PASSWORD` may be one the books will not stay open on.
 * Sign-in then stops at the change-password screen, and every spec that
 * looks for the day's card waits out its timeout. The suite is not that
 * deployment: it signs in and records. When the configured password would
 * be refused as guessable, the suite uses the one it was written against.
 *
 * TypeScript that Node runs as written, like `test-database-url.ts`: the
 * guessability rule stays in the domain, and this file only decides which
 * password the suite keeps. It imports nothing.
 */

/** The password the specs and CI were written against. The domain holds it is not guessable. */
export const FIXTURE_SEED_PASSWORD = "changeme-local-only";

/**
 * The password the suite should seed and type.
 *
 * An absent one is the fixture. One the caller says is guessable — a listed
 * word, a keyboard walk, or the account's own handle — is replaced by the
 * fixture, so the books open. Any other password is kept, which is how a
 * run points the suite at accounts it seeded itself.
 */
export function seedPasswordForSuite(
  configured: string | undefined,
  isGuessable: (password: string) => boolean,
): string {
  if (configured === undefined || configured === "") return FIXTURE_SEED_PASSWORD;
  if (isGuessable(configured)) return FIXTURE_SEED_PASSWORD;
  return configured;
}

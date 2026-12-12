/**
 * Whether a password has already appeared in a public breach corpus.
 *
 * Uses the Have I Been Pwned Passwords range API (k-anonymity): only the first
 * five characters of the SHA-1 hex digest leave this process. The API never
 * sees the password or the full hash.
 *
 * On a password **set**, a check that cannot complete is a refusal (fail
 * closed). Sign-in does not call this module.
 */

import { createHash } from "node:crypto";
import { HIBP_PASSWORDS_HOST, assertAllowedOutboundUrl, guardedFetch } from "./egress";

const RANGE_URL = `https://${HIBP_PASSWORDS_HOST}/range/`;
const DEFAULT_TIMEOUT_MS = 5_000;

export class BreachedPasswordCheckFailed extends Error {
  constructor(cause?: unknown) {
    super("The breached-password check could not be completed", { cause });
    this.name = "BreachedPasswordCheckFailed";
  }
}

export interface BreachedPasswordLookup {
  /** Returns the raw newline-separated suffix:count body for a five-char prefix. */
  readonly fetchRange: (prefix: string) => Promise<string>;
}

function sha1HexUpper(password: string): string {
  // HIBP Passwords range API requires SHA-1; only the 5-char prefix is sent.
  return createHash("sha1") // NOSONAR typescript:S4790 — protocol mandate, not password storage
    .update(password, "utf8")
    .digest("hex")
    .toUpperCase();
}

function rangeInBody(body: string, suffix: string): boolean {
  // Each line is `SUFFIX:COUNT`. Walk rather than a regex on attacker-controlled
  // body text (js/polynomial-redos).
  const lines = body.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const colon = trimmed.indexOf(":");
    const candidate = colon === -1 ? trimmed : trimmed.slice(0, colon);
    if (candidate.toUpperCase() === suffix) return true;
  }
  return false;
}

/**
 * Default transport: HIBP range API, five-second timeout, `Add-Padding` so
 * response sizes do not leak how common a prefix is.
 */
export function hibpRangeLookup(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): BreachedPasswordLookup {
  const fetchAllowed = guardedFetch([HIBP_PASSWORDS_HOST], fetchImpl);
  return {
    async fetchRange(prefix: string): Promise<string> {
      const target = `${RANGE_URL}${prefix}`;
      // Refuse before the timer starts when a caller somehow rebuilt the URL.
      assertAllowedOutboundUrl(target, [HIBP_PASSWORDS_HOST]);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchAllowed(target, {
          headers: {
            "Add-Padding": "true",
            "User-Agent": "mytaximanager-breached-password-check",
          },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new BreachedPasswordCheckFailed(
            new Error(`HIBP range API answered ${response.status}`),
          );
        }
        return await response.text();
      } catch (error) {
        if (error instanceof BreachedPasswordCheckFailed) throw error;
        throw new BreachedPasswordCheckFailed(error);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * True when the process should skip the corpus (test suites only).
 *
 * A deployment refuses to start with `MTM_SKIP_BREACHED_PASSWORD_CHECK`
 * (`insecure-production.ts`).
 */
function breachedPasswordCheckSkipped(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return environment.MTM_SKIP_BREACHED_PASSWORD_CHECK === "1";
}

/**
 * True when `password` appears in the breach corpus.
 *
 * Throws `BreachedPasswordCheckFailed` when the corpus cannot be reached —
 * callers that set a password must refuse rather than store it unchecked.
 * When `MTM_SKIP_BREACHED_PASSWORD_CHECK=1`, answers false without calling out.
 */
export async function passwordIsBreached(
  password: string,
  lookup: BreachedPasswordLookup = hibpRangeLookup(),
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<boolean> {
  if (breachedPasswordCheckSkipped(environment)) return false;
  const digest = sha1HexUpper(password);
  const prefix = digest.slice(0, 5);
  const suffix = digest.slice(5);
  const body = await lookup.fetchRange(prefix);
  return rangeInBody(body, suffix);
}

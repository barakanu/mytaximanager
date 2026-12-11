/**
 * Password and PIN hashing.
 *
 * Argon2id with a random salt for every new digest. Four properties matter
 * here, and each one is a deliberate choice rather than a default:
 *
 *   — **Nothing blocks.** The derivation runs off the event loop (hash-wasm's
 *     WASM path). A sign-in costs the person signing in and nobody else.
 *
 *   — **The stored value says how it was made**, in the PHC string format:
 *     `$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>`. A digest that omitted
 *     its parameters would pin the work factor for ever. Recording them means
 *     the cost can be raised on any deployment and old credentials keep
 *     working until their owner next signs in.
 *
 *   — **A verify says whether it is out of date.** `needsRehash` lets the
 *     sign-in path re-store a secret at the current cost — including a legacy
 *     `$scrypt$…` digest written before Argon2id — so raising the factor
 *     actually reaches the stored data.
 *
 *   — **The work is bounded.** Every derivation, hash or verify, takes a slot
 *     from one process-wide limiter (`concurrency.ts`). A verify arriving when
 *     the slots are taken and the waiting line is full is refused with
 *     `credentialCheckBusy()` instead of joining an unbounded pile of
 *     memory-hard derivations. Hashing waits instead: nobody reaches it
 *     without already being signed in.
 *
 * The comparison is constant-time at the KDF layer. A PIN is hashed exactly
 * like a password: it is a convenience unlock on one device, never a weaker
 * stored secret.
 */

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { argon2id, argon2Verify } from "hash-wasm";
import { type ConcurrencyLimiter, createConcurrencyLimiter } from "./concurrency";

/**
 * The machine could not run the derivation at all.
 *
 * It means what a busy limiter means to a caller: nothing was compared, so the
 * attempt was not a guess and must be handed back. Named rather than rethrown
 * raw because the log line prints only the error's name, and "RangeError" on
 * the sign-in path is a puzzle where "CredentialCheckFailed" is a diagnosis;
 * the original travels as its `cause`.
 */
export class CredentialCheckFailed extends Error {
  constructor(cause: unknown) {
    super("A credential check could not be completed", { cause });
    this.name = "CredentialCheckFailed";
  }
}

const KEY_LENGTH = 32;
const SALT_BYTES = 16;

/** Legacy scrypt digests still verify; new hashes never write this form. */
const LEGACY_SCRYPT_KEY_LENGTH = 64;

export interface Argon2idParameters {
  /** Memory in kibibytes. */
  readonly memoryKib: number;
  /** Iterations (time cost). */
  readonly iterations: number;
  /** Parallelism. */
  readonly parallelism: number;
}

/**
 * What this deployment hashes with today.
 *
 * 64 MiB, three passes, one lane — OWASP's roomy Argon2id recommendation for
 * interactive logins. Enough that guessing a stolen digest is expensive,
 * little enough that a manager on a phone does not notice.
 */
export const DEFAULT_ARGON2ID_PARAMETERS: Argon2idParameters = {
  memoryKib: 65_536,
  iterations: 3,
  parallelism: 1,
};

/** Kept so tests can still mint and read legacy `$scrypt$…` digests. */
export interface ScryptParameters {
  readonly ln: number;
  readonly r: number;
  readonly p: number;
}

export const DEFAULT_SCRYPT_PARAMETERS: ScryptParameters = { ln: 16, r: 8, p: 1 };

const MAX_ARGON2_MEMORY_KIB = 2 ** 20; // 1 GiB
const MAX_ARGON2_ITERATIONS = 16;
const MAX_ARGON2_PARALLELISM = 16;
const MAX_SCRYPT_DERIVATION_BYTES = 2 ** 30;
const MAX_SCRYPT_PARALLELISATION = 16;

/**
 * Derivations allowed to run at once, process-wide.
 *
 * Two at once keeps about 128 MB of Argon2id memory under the compiled factor
 * and leaves libuv / WASM room for DNS and the rest of the request.
 */
export const SECRET_MAX_CONCURRENT = 2;

/** Verifications allowed to wait for a slot before new ones are refused. */
export const SECRET_MAX_WAITING = 8;

const LIMITER_KEY = Symbol.for("mtm.security.secretLimiter");

function secretLimiter(): ConcurrencyLimiter {
  const holder = globalThis as { [LIMITER_KEY]?: ConcurrencyLimiter };
  holder[LIMITER_KEY] ??= createConcurrencyLimiter({
    maxConcurrent: SECRET_MAX_CONCURRENT,
    maxWaiting: SECRET_MAX_WAITING,
  });
  return holder[LIMITER_KEY];
}

/**
 * Cost used for new hashes.
 *
 * `MTM_ARGON2_MEMORY_KIB` exists so an integration suite that hashes a hundred
 * secrets does not spend tens of seconds doing it. It can only lower the
 * compiled memory, never raise it, and a deployment refuses to start with it
 * at all (`insecure-production.ts`).
 */
export function currentArgon2idParameters(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Argon2idParameters {
  const configured = environment.MTM_ARGON2_MEMORY_KIB?.trim();
  if (configured === undefined || configured === "") return DEFAULT_ARGON2ID_PARAMETERS;

  const memoryKib = Number(configured);
  if (
    !/^\d+$/.test(configured) ||
    memoryKib < 8 ||
    memoryKib > DEFAULT_ARGON2ID_PARAMETERS.memoryKib
  ) {
    throw new Error(
      `MTM_ARGON2_MEMORY_KIB must be a whole number between 8 and ${DEFAULT_ARGON2ID_PARAMETERS.memoryKib} ` +
        `(received: ${configured})`,
    );
  }
  return { ...DEFAULT_ARGON2ID_PARAMETERS, memoryKib };
}

/** Legacy helper: still used when tests mint a `$scrypt$…` digest by hand. */
export function currentScryptParameters(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): ScryptParameters {
  const configured = environment.MTM_SCRYPT_COST?.trim();
  if (configured === undefined || configured === "") return DEFAULT_SCRYPT_PARAMETERS;

  const ln = Number(configured);
  if (!/^\d+$/.test(configured) || ln < 1 || ln > DEFAULT_SCRYPT_PARAMETERS.ln) {
    throw new Error(
      `MTM_SCRYPT_COST must be a whole number between 1 and ${DEFAULT_SCRYPT_PARAMETERS.ln} ` +
        `(received: ${configured})`,
    );
  }
  return { ...DEFAULT_SCRYPT_PARAMETERS, ln };
}

/**
 * Reads the configured costs once, so a malformed env stops the process at
 * start with its name in the log.
 */
export function assertSecretConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): void {
  currentArgon2idParameters(environment);
  currentScryptParameters(environment);
}

/** Base64 without its padding, as the PHC string format writes it. */
function toBase64(bytes: Uint8Array): string {
  const encoded = Buffer.from(bytes).toString("base64");
  let end = encoded.length;
  while (end > 0 && encoded.charCodeAt(end - 1) === 61) end -= 1;
  return encoded.slice(0, end);
}

function fromBase64(text: string): Buffer | null {
  const bytes = Buffer.from(text, "base64");
  return toBase64(bytes) === text ? bytes : null;
}

function encodeArgon2id(
  parameters: Argon2idParameters,
  salt: Uint8Array,
  hash: Uint8Array,
): string {
  const { memoryKib, iterations, parallelism } = parameters;
  return `$argon2id$v=19$m=${memoryKib},t=${iterations},p=${parallelism}$${toBase64(salt)}$${toBase64(hash)}`;
}

const ARGON2ID_DIGEST =
  /^\$argon2id\$v=19\$m=([1-9]\d{0,7}),t=([1-9]\d{0,2}),p=([1-9]\d{0,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

const SCRYPT_DIGEST =
  /^\$scrypt\$ln=([1-9]\d?),r=([1-9]\d{0,2}),p=([1-9]\d{0,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

function memoryForScrypt(parameters: ScryptParameters): number {
  return 128 * 2 ** parameters.ln * parameters.r;
}

function parseArgon2id(
  stored: string,
): { parameters: Argon2idParameters; salt: Buffer; hash: Buffer } | null {
  const match = ARGON2ID_DIGEST.exec(stored);
  if (!match) return null;
  const [, m, t, p, encodedSalt, encodedHash] = match;
  const parameters = {
    memoryKib: Number(m),
    iterations: Number(t),
    parallelism: Number(p),
  };
  if (
    parameters.memoryKib > MAX_ARGON2_MEMORY_KIB ||
    parameters.iterations > MAX_ARGON2_ITERATIONS ||
    parameters.parallelism > MAX_ARGON2_PARALLELISM
  ) {
    return null;
  }
  const salt = fromBase64(encodedSalt ?? "");
  const hash = fromBase64(encodedHash ?? "");
  if (!salt || salt.length < SALT_BYTES || !hash || hash.length !== KEY_LENGTH) return null;
  return { parameters, salt, hash };
}

function parseScrypt(
  stored: string,
): { parameters: ScryptParameters; salt: Buffer; hash: Buffer } | null {
  const match = SCRYPT_DIGEST.exec(stored);
  if (!match) return null;
  const [, ln, r, p, encodedSalt, encodedHash] = match;
  const parameters = { ln: Number(ln), r: Number(r), p: Number(p) };
  if (
    memoryForScrypt(parameters) > MAX_SCRYPT_DERIVATION_BYTES ||
    parameters.p > MAX_SCRYPT_PARALLELISATION
  ) {
    return null;
  }
  const salt = fromBase64(encodedSalt ?? "");
  const hash = fromBase64(encodedHash ?? "");
  if (!salt || salt.length < SALT_BYTES || !hash || hash.length !== LEGACY_SCRYPT_KEY_LENGTH) {
    return null;
  }
  return { parameters, salt, hash };
}

function deriveScrypt(secret: string, salt: Buffer, parameters: ScryptParameters): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      secret,
      salt,
      LEGACY_SCRYPT_KEY_LENGTH,
      {
        N: 2 ** parameters.ln,
        r: parameters.r,
        p: parameters.p,
        maxmem: 2 * memoryForScrypt(parameters),
      },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

export async function hashSecret(secret: string): Promise<string> {
  const parameters = currentArgon2idParameters();
  const salt = randomBytes(SALT_BYTES);
  const encoded = await secretLimiter().run(
    () =>
      argon2id({
        password: secret,
        salt,
        parallelism: parameters.parallelism,
        iterations: parameters.iterations,
        memorySize: parameters.memoryKib,
        hashLength: KEY_LENGTH,
        outputType: "encoded",
      }),
    { waitUnbounded: true },
  );
  return encoded;
}

async function verifyArgon2id(secret: string, stored: string): Promise<boolean> {
  if (!parseArgon2id(stored)) return false;
  try {
    return await argon2Verify({ password: secret, hash: stored });
  } catch (error) {
    throw new CredentialCheckFailed(error);
  }
}

async function verifyScrypt(secret: string, stored: string): Promise<boolean> {
  const parsed = parseScrypt(stored);
  if (!parsed) return false;
  try {
    const actual = await deriveScrypt(secret, parsed.salt, parsed.parameters);
    return timingSafeEqual(actual, parsed.hash);
  } catch (error) {
    throw new CredentialCheckFailed(error);
  }
}

/**
 * Compares a secret with a stored digest.
 *
 * Answers true or false when it compared them, and throws when it could not:
 * `auth.busy` (an `AppError`) if the limiter's line was full,
 * `CredentialCheckFailed` if the derivation itself would not run.
 */
export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  if (stored.startsWith("$argon2id$")) {
    return secretLimiter().run(() => verifyArgon2id(secret, stored));
  }
  if (stored.startsWith("$scrypt$")) {
    return secretLimiter().run(() => verifyScrypt(secret, stored));
  }
  return false;
}

/**
 * True when a stored digest was made with parameters this deployment no longer
 * uses (including any legacy scrypt digest), so the sign-in path can re-store
 * it at the current Argon2id cost.
 */
export function needsRehash(stored: string): boolean {
  if (stored.startsWith("$scrypt$")) return true;
  const parsed = parseArgon2id(stored);
  if (!parsed) return true;
  const current = currentArgon2idParameters();
  return (
    parsed.parameters.memoryKib !== current.memoryKib ||
    parsed.parameters.iterations !== current.iterations ||
    parsed.parameters.parallelism !== current.parallelism
  );
}

/**
 * A well-formed Argon2id digest no secret can match.
 *
 * Verified in place of a missing account or a device with no code, so a
 * refusal takes as long as a real one and cannot be told apart by a stopwatch.
 */
export function decoyDigest(): string {
  const parameters = currentArgon2idParameters();
  return encodeArgon2id(parameters, new Uint8Array(SALT_BYTES), new Uint8Array(KEY_LENGTH));
}

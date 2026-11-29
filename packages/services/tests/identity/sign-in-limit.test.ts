import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGN_IN_ACCOUNT_MAX_ATTEMPTS,
  SIGN_IN_IP_MAX_ATTEMPTS,
  SIGN_IN_MAX_ATTEMPTS,
  accountThrottleIdentity,
  hashSignInClientAddress,
  hashSignInIdentity,
  hashSignInSource,
  typedThrottleIdentity,
} from "@mtm/platform/security";
import {
  clearStoredSignInAttempts,
  purgeExpiredSignInAttempts,
  releaseAttempt,
  reserveSignInAttempt,
  reserveUnlockAttempt,
  settleSuccessfulSignIn,
} from "../../src/identity/sign-in-limit";
import { signInWithPassword } from "../../src/identity/sign-in";
import { db, resetDatabase } from "../support/helpers";

/**
 * The throttle is a security control, so the property that matters is not
 * "eight sequential guesses are refused" — it is that no more than eight
 * attempts get through when they arrive together. A counter that is read before
 * the verification and written after it lets every one of them through.
 */

const IDENTITY = "someone@test.local";
const ADDRESS = "203.0.113.7";

async function attemptsFor(hash: string): Promise<number | undefined> {
  return (await db.signInAttempt.findUnique({ where: { identityHash: hash } }))?.attempts;
}

beforeEach(resetDatabase);

describe("reserveSignInAttempt", () => {
  it("lets exactly the limit through when every attempt arrives at once", async () => {
    const reservations = await Promise.all(
      Array.from({ length: 5 * SIGN_IN_MAX_ATTEMPTS }, () => reserveSignInAttempt(IDENTITY)),
    );

    expect(reservations.filter((each) => each.allowed)).toHaveLength(SIGN_IN_MAX_ATTEMPTS);
    const refused = reservations.filter((each) => !each.allowed);
    expect(refused.every((each) => each.retryAfterMinutes > 0)).toBe(true);
    expect(refused.every((each) => each.counted.length === 0)).toBe(true);

    // Saturated one past the limit, not run up by the flood.
    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBe(SIGN_IN_MAX_ATTEMPTS + 1);
  });

  it("never stores the identifier or the address itself", async () => {
    await reserveSignInAttempt(IDENTITY, ADDRESS);
    const rows = await db.signInAttempt.findMany();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.identityHash).not.toContain("someone");
      expect(row.identityHash).not.toContain("203");
      expect(row.identityHash).toMatch(/^[0-9a-f]{64}(:[0-9a-f]{64})?$/);
    }
  });

  it("keeps a stranger's guesses to the address they came from", async () => {
    // Keyed on the account alone, eight wrong passwords from anyone kept the
    // holder out, every quarter of an hour, for as long as someone bothered.
    const stranger = "198.51.100.23";
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      expect((await reserveSignInAttempt(IDENTITY, stranger)).allowed).toBe(true);
    }
    expect((await reserveSignInAttempt(IDENTITY, stranger)).allowed).toBe(false);

    expect((await reserveSignInAttempt(IDENTITY, ADDRESS)).allowed).toBe(true);
  });

  it("holds the identity to a ceiling across every address", async () => {
    await db.signInAttempt.create({
      data: {
        identityHash: hashSignInIdentity(IDENTITY),
        attempts: SIGN_IN_ACCOUNT_MAX_ATTEMPTS,
        firstAttemptAt: new Date(),
      },
    });

    const reservation = await reserveSignInAttempt(IDENTITY, ADDRESS);
    expect(reservation.allowed).toBe(false);
    expect(await attemptsFor(hashSignInSource(IDENTITY, ADDRESS))).toBe(0);
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(0);
  });

  it("lets no single address fill the identity's ceiling", async () => {
    const reservations = await Promise.all(
      Array.from({ length: 2 * SIGN_IN_IP_MAX_ATTEMPTS }, (_, index) =>
        reserveSignInAttempt(`random-${index}@test.local`, ADDRESS),
      ),
    );
    expect(reservations.filter((each) => each.allowed)).toHaveLength(SIGN_IN_IP_MAX_ATTEMPTS);
    expect(SIGN_IN_IP_MAX_ATTEMPTS).toBeLessThan(SIGN_IN_ACCOUNT_MAX_ATTEMPTS);
  });

  it("caps one address across many identities", async () => {
    const reservations = await Promise.all(
      Array.from({ length: SIGN_IN_IP_MAX_ATTEMPTS + 20 }, (_, index) =>
        reserveSignInAttempt(`random-${index}@test.local`, ADDRESS),
      ),
    );
    expect(reservations.filter((each) => each.allowed)).toHaveLength(SIGN_IN_IP_MAX_ATTEMPTS);
  });

  it("does not spend an identity's attempts on an address that is already refused", async () => {
    await db.signInAttempt.create({
      data: {
        identityHash: hashSignInClientAddress(ADDRESS),
        attempts: SIGN_IN_IP_MAX_ATTEMPTS,
        firstAttemptAt: new Date(),
      },
    });

    const reservation = await reserveSignInAttempt(IDENTITY, ADDRESS);
    expect(reservation.allowed).toBe(false);
    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBe(0);
  });

  it("starts a fresh window once the previous one has elapsed", async () => {
    const hash = hashSignInIdentity(IDENTITY);
    await db.signInAttempt.create({
      data: {
        identityHash: hash,
        attempts: SIGN_IN_MAX_ATTEMPTS + 1,
        firstAttemptAt: new Date(2020, 0, 1),
      },
    });

    const reservation = await reserveSignInAttempt(IDENTITY);
    expect(reservation).toMatchObject({ allowed: true, retryAfterMinutes: 0 });
    expect(await attemptsFor(hash)).toBe(1);
  });
});

describe("reserveUnlockAttempt", () => {
  it("caps one address however many device keys it invents", async () => {
    // A device key is derived from a cookie the caller wrote itself, so a
    // fresh one every request fills no device window. Without the address
    // ceiling that is an unbounded number of scrypt derivations from one
    // caller, and the process-wide limiter answers everyone else "busy".
    const reservations = await Promise.all(
      Array.from({ length: SIGN_IN_IP_MAX_ATTEMPTS + 20 }, (_, index) =>
        reserveUnlockAttempt(`pin:device-${index}`, ADDRESS),
      ),
    );

    expect(reservations.filter((each) => each.allowed)).toHaveLength(SIGN_IN_IP_MAX_ATTEMPTS);
  });

  it("shares the address ceiling with signing in", async () => {
    // One table, one address window: guesses at codes must not buy a fresh
    // budget of guesses at passwords from the same address.
    await reserveUnlockAttempt("pin:device", ADDRESS);
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(1);
    await reserveSignInAttempt(IDENTITY, ADDRESS);
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(2);
  });

  it("counts only the device window when no address is vouched for", async () => {
    const reservation = await reserveUnlockAttempt("pin:device", null);
    expect(reservation.allowed).toBe(true);
    expect(await db.signInAttempt.count()).toBe(1);
  });
});

describe("an identifier that names nobody", () => {
  it("cannot be typed into another window", async () => {
    // Sign-in accepts any string. Were the typed identifier its own key, typing
    // `account:<id>` would fill the window of the account with that id and lock
    // its holder out of their own books, from a form that never named them.
    const account = accountThrottleIdentity("0192f1d8-3c4b-7a5e-9f00-112233445566");

    await signInWithPassword(account, "not the password", ADDRESS);

    expect(await attemptsFor(hashSignInIdentity(account))).toBeUndefined();
    expect(await attemptsFor(hashSignInIdentity(typedThrottleIdentity(account)))).toBe(1);
  });
});

describe("releaseAttempt", () => {
  it("hands back an attempt that was never a guess", async () => {
    const reservation = await reserveSignInAttempt(IDENTITY, ADDRESS);
    await releaseAttempt(reservation);

    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBe(0);
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(0);
  });

  it("leaves a window that restarted in the meantime alone", async () => {
    const reservation = await reserveSignInAttempt(IDENTITY);
    const hash = hashSignInIdentity(IDENTITY);
    await db.signInAttempt.update({
      where: { identityHash: hash },
      data: { attempts: 3, firstAttemptAt: new Date(Date.now() + 1000) },
    });

    await releaseAttempt(reservation);
    expect(await attemptsFor(hash)).toBe(3);
  });

  it("never takes a window below zero", async () => {
    // A count under zero would be guesses owed: the window would let more than
    // the limit through before it filled.
    const reservation = await reserveSignInAttempt(IDENTITY);
    await releaseAttempt(reservation);
    await releaseAttempt(reservation);

    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBe(0);
  });
});

describe("settleSuccessfulSignIn", () => {
  it("drops the identity's window and gives the address only its attempt back", async () => {
    await reserveSignInAttempt("another@test.local", ADDRESS);
    await reserveSignInAttempt(IDENTITY, ADDRESS);
    const reservation = await reserveSignInAttempt(IDENTITY, ADDRESS);

    await settleSuccessfulSignIn(IDENTITY, reservation);

    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBeUndefined();
    expect(await attemptsFor(hashSignInSource(IDENTITY, ADDRESS))).toBeUndefined();
    // Three reserved from this address, one of them settled: a valid account
    // must not become a way to reset the address ceiling between guesses.
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(2);
  });
});

describe("clearStoredSignInAttempts", () => {
  it("drops the window", async () => {
    await reserveSignInAttempt(IDENTITY);
    await clearStoredSignInAttempts(IDENTITY);
    expect(await db.signInAttempt.count()).toBe(0);
  });

  it("drops the identity's windows from every address, and nobody else's", async () => {
    // A manager's reset must not leave the holder locked out of the phone
    // they guessed from.
    await reserveSignInAttempt(IDENTITY, ADDRESS);
    await reserveSignInAttempt(IDENTITY, "198.51.100.23");
    await reserveSignInAttempt("other@test.local", ADDRESS);

    await clearStoredSignInAttempts(IDENTITY);

    expect(await attemptsFor(hashSignInIdentity(IDENTITY))).toBeUndefined();
    expect(await attemptsFor(hashSignInSource(IDENTITY, ADDRESS))).toBeUndefined();
    expect(await attemptsFor(hashSignInSource(IDENTITY, "198.51.100.23"))).toBeUndefined();
    expect(await attemptsFor(hashSignInSource("other@test.local", ADDRESS))).toBe(1);
    expect(await attemptsFor(hashSignInClientAddress(ADDRESS))).toBe(2);
  });
});

describe("purgeExpiredSignInAttempts", () => {
  it("removes elapsed windows and keeps live ones", async () => {
    await reserveSignInAttempt(IDENTITY);
    await reserveSignInAttempt("other@test.local");
    const stale = await db.signInAttempt.findFirst();
    if (!stale) throw new Error("expected a window");
    await db.signInAttempt.update({
      where: { identityHash: stale.identityHash },
      data: { firstAttemptAt: new Date(2020, 0, 1) },
    });

    expect(await purgeExpiredSignInAttempts()).toBe(1);
    expect(await db.signInAttempt.count()).toBe(1);
  });
});

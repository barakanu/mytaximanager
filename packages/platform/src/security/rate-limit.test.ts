import { describe, expect, it } from "vitest";
import {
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
  throttledAddress,
  typedThrottleIdentity,
  verdictForReservation,
} from "./rate-limit";

describe("hashSignInIdentity", () => {
  it("is stable and case-insensitive", () => {
    expect(hashSignInIdentity("Ada@Example.com")).toBe(hashSignInIdentity("ada@example.com"));
  });

  it("does not return the identifier", () => {
    expect(hashSignInIdentity("lovelace")).not.toContain("lovelace");
  });

  it("does not collide with an address hash of the same string", () => {
    expect(hashSignInIdentity("10.0.0.1")).not.toBe(hashSignInClientAddress("10.0.0.1"));
  });
});

describe("hashSignInSource", () => {
  it("files every address of an identity under that identity's prefix", () => {
    const account = accountThrottleIdentity("0192f1d8-3c4b-7a5e-9f00-112233445566");
    const prefix = sourceKeyPrefix(account);
    expect(hashSignInSource(account, "203.0.113.7").startsWith(prefix)).toBe(true);
    expect(hashSignInSource(account, "2001:db8::1").startsWith(prefix)).toBe(true);
    expect(hashSignInSource(typedThrottleIdentity(account), "203.0.113.7").startsWith(prefix)).toBe(
      false,
    );
  });

  it("stores neither the identity nor the address", () => {
    const key = hashSignInSource("lovelace", "203.0.113.7");
    expect(key).toMatch(/^[0-9a-f]{64}:[0-9a-f]{64}$/);
    expect(key).not.toContain("lovelace");
    expect(key).not.toContain("203");
  });

  it("differs from one address to the next", () => {
    expect(hashSignInSource("lovelace", "203.0.113.7")).not.toBe(
      hashSignInSource("lovelace", "203.0.113.8"),
    );
  });
});

describe("throttledAddress", () => {
  it("keeps an IPv4 address whole", () => {
    expect(throttledAddress(" 203.0.113.7 ")).toBe("203.0.113.7");
  });

  it("files an IPv6 address under its /64, however it is spelled", () => {
    const network = "2001:db8:0:1::/64";
    expect(throttledAddress("2001:db8:0:1::1")).toBe(network);
    expect(throttledAddress("2001:DB8:0000:0001:dead:beef:0:1")).toBe(network);
    expect(throttledAddress("2001:db8:0:1:ffff:ffff:ffff:ffff")).toBe(network);
    expect(throttledAddress("2001:db8:0:1::1%eth0")).toBe(network);
    expect(throttledAddress("2001:db8:0:2::1")).not.toBe(network);
  });

  it("reads an embedded IPv4 tail and a leading ::", () => {
    expect(throttledAddress("64:ff9b::192.0.2.1")).toBe("64:ff9b:0:0::/64");
    expect(throttledAddress("::1")).toBe("0:0:0:0::/64");
  });

  it("gives every address of one /64 one window", () => {
    expect(hashSignInClientAddress("2001:db8::1")).toBe(hashSignInClientAddress("2001:db8::2"));
    expect(hashSignInSource("lovelace", "2001:db8::1")).toBe(
      hashSignInSource("lovelace", "2001:db8::abcd"),
    );
  });
});

describe("the account ceiling", () => {
  it("is out of reach of any single address", () => {
    expect(SIGN_IN_ACCOUNT_MAX_ATTEMPTS).toBeGreaterThan(SIGN_IN_IP_MAX_ATTEMPTS);
    expect(SIGN_IN_ACCOUNT_MAX_ATTEMPTS).toBeGreaterThan(SIGN_IN_MAX_ATTEMPTS);
  });
});

describe("throttle identities", () => {
  const id = "0192f1d8-3c4b-7a5e-9f00-112233445566";

  it("keys an account on its id, whatever was typed to name it", () => {
    expect(accountThrottleIdentity(id)).toBe(`account:${id}`);
  });

  it("keeps every kind of window apart", () => {
    // All four kinds land in one `sign_in_attempts` table, so two of them
    // sharing a row would let guesses at one spend the other's attempts.
    const windows = [
      accountThrottleIdentity(id),
      reauthThrottleIdentity(id),
      typedThrottleIdentity(id),
      deviceThrottleIdentity(id),
    ].map(hashSignInIdentity);
    expect(new Set(windows).size).toBe(4);
  });

  it("keys a device on the digest of its marker, never on the marker", () => {
    const marker = "a-device-marker";
    expect(deviceThrottleIdentity(marker)).toMatch(/^pin:[0-9a-f]{64}$/);
    expect(deviceThrottleIdentity(marker)).not.toContain(marker);
  });

  it("cannot be reached by an identifier somebody types", () => {
    // Sign-in takes any string, so a prefix on the derived identities alone
    // proves nothing: what was typed is namespaced too, and a derived identity
    // typed into the form hashes into the typed namespace instead of its own.
    for (const derived of [
      accountThrottleIdentity(id),
      reauthThrottleIdentity(id),
      deviceThrottleIdentity(id),
    ]) {
      expect(hashSignInIdentity(typedThrottleIdentity(derived))).not.toBe(
        hashSignInIdentity(derived),
      );
    }
  });
});

describe("verdictForReservation", () => {
  const start = 1_000_000;

  it("allows the attempt that fills the window exactly", () => {
    expect(
      verdictForReservation({ attempts: SIGN_IN_MAX_ATTEMPTS, firstAttemptAt: start }, start + 1),
    ).toEqual({ allowed: true, retryAfterMinutes: 0 });
  });

  it("refuses the attempt past the cap, saying how long to wait", () => {
    const blocked = verdictForReservation(
      { attempts: SIGN_IN_MAX_ATTEMPTS + 1, firstAttemptAt: start },
      start + 60_000,
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMinutes).toBe(Math.ceil((SIGN_IN_WINDOW_MS - 60_000) / 60_000));
  });

  it("honours a custom cap for addresses", () => {
    const full = { attempts: SIGN_IN_IP_MAX_ATTEMPTS, firstAttemptAt: start };
    expect(verdictForReservation(full, start + 1, SIGN_IN_IP_MAX_ATTEMPTS).allowed).toBe(true);
    expect(
      verdictForReservation(
        { ...full, attempts: SIGN_IN_IP_MAX_ATTEMPTS + 1 },
        start + 1,
        SIGN_IN_IP_MAX_ATTEMPTS,
      ).allowed,
    ).toBe(false);
  });

  it("never asks for less than a minute", () => {
    expect(
      verdictForReservation(
        { attempts: SIGN_IN_MAX_ATTEMPTS + 1, firstAttemptAt: start },
        start + SIGN_IN_WINDOW_MS + 5,
      ).retryAfterMinutes,
    ).toBe(1);
  });
});

describe("combineVerdicts", () => {
  it("keeps the longer wait when either side blocks", () => {
    expect(
      combineVerdicts(
        { allowed: false, retryAfterMinutes: 3 },
        { allowed: false, retryAfterMinutes: 10 },
      ),
    ).toEqual({ allowed: false, retryAfterMinutes: 10 });
  });

  it("returns the identity verdict when no address is given", () => {
    expect(combineVerdicts({ allowed: true, retryAfterMinutes: 0 }, null)).toEqual({
      allowed: true,
      retryAfterMinutes: 0,
    });
  });
});

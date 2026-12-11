import { describe, expect, it } from "vitest";
import { describeError, scrubContext, scrubText } from "./scrub";

describe("describing a thrown value", () => {
  it("keeps its class, code and digest", () => {
    expect(describeError({ code: "ECONNREFUSED", digest: 42 })).toEqual({
      error: "Unknown",
      code: "ECONNREFUSED",
      digest: "42",
    });
    const prose = Object.assign(new Error("m"), { code: "not a code at all" });
    delete prose.stack;
    expect(describeError(prose)).toEqual({ error: "Error" });
    // A code that is not a short identifier is not a code: an object stays out.
    expect(describeError({ code: { table: "users" } })).toEqual({ error: "Unknown" });
  });

  it("names anything that is not an Error as `errorName` in the domain does", () => {
    // `errorName` (`@mtm/domain/errors`) answers "Unknown": a job that throws
    // a string is one name in its `.failed` line and in its report.
    expect(describeError("a string").error).toBe("Unknown");
    expect(describeError(null).error).toBe("Unknown");
    expect(describeError({}).error).toBe("Unknown");
  });
});

describe("scrubbing", () => {
  it("removes addresses, identifiers, tokens, quoted values and figures from text", () => {
    expect(
      scrubText(
        "user 0b6f3c1e-8a2d-4d6e-9f10-1234567890ab paid 12 500 to grace@example.com via " +
          "postgresql://mtm:secret@db:5432/x with 'Hopper' and token eyJhbGciOiJIUzI1NiJ9abcdefgh",
      ),
    ).toBe('user [id] paid # to [email] via [url] with "…" and token [token]');
    expect(scrubText("for curie@mail.example.test")).toBe("for [email]");
    expect(scrubText("Key (username)=(hopper) already exists")).toBe(
      "Key (username)=(…) already exists",
    );
  });

  // A URL's scheme is bounded ({0,64}). Unbounded, the regex tries every start
  // in a run of letters to its end: over this many letters that is tens of
  // seconds, and the test's timeout says so, where the bounded one takes a few
  // milliseconds. No clock is read here, so a slow machine fails nothing.
  it("scrubs a long letter run without thrashing on a missing URL scheme", () => {
    expect(scrubText(`${"a".repeat(200_000)} not a url`)).toContain("not a url");
  });

  it("keeps the scheduler's own figures, which a failed job's report carries", () => {
    expect(
      scrubContext({
        job: "weekly-digest",
        day: "2026-09-14",
        attempt: 1,
        ms: 1234,
        retryAt: "2026-09-14T07:01:00.000Z",
        giveUpAt: "2026-09-17T07:00:00.000Z",
        slot: "2026-09-14T07:00:00.000Z",
        failedAttempts: 40,
      }),
    ).toEqual({
      job: "weekly-digest",
      day: "2026-09-14",
      attempt: 1,
      ms: 1234,
      retryAt: "2026-09-14T07:01:00.000Z",
      giveUpAt: "2026-09-17T07:00:00.000Z",
      slot: "2026-09-14T07:00:00.000Z",
      failedAttempts: 40,
    });
  });

  it("keeps labels, drops objects, and scrubs the rest of a context", () => {
    expect(
      scrubContext({
        digest: "1234567890",
        day: "2026-09-14",
        job: 7,
        amount: 125_000,
        method: "POST",
        ok: true,
        missing: null,
        rows: [{ amount: 1 }],
        detail: "for grace@example.com",
        long: "word ".repeat(100),
      }),
    ).toEqual({
      digest: "1234567890",
      day: "2026-09-14",
      job: 7,
      amount: "#",
      method: "POST",
      ok: true,
      missing: null,
      detail: "for [email]",
      long: "word ".repeat(40),
    });
  });

  // The browser reports the digest it was handed; a field named `digest` does
  // not make what arrives in it an identifier.
  it("keeps a digest shaped like one and scrubs one that is not", () => {
    expect(scrubContext({ digest: 2_807_352_389 })).toEqual({ digest: "2807352389" });
    expect(scrubContext({ digest: "Key (email)=(grace@example.com) exists" })).toEqual({
      digest: "Key (email)=(…) exists",
    });
  });
});

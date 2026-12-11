import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  BreachedPasswordCheckFailed,
  hibpRangeLookup,
  passwordIsBreached,
} from "./breached-passwords";

function sha1Upper(value: string): string {
  return createHash("sha1").update(value, "utf8").digest("hex").toUpperCase();
}

describe("passwordIsBreached", () => {
  it("reports a password whose suffix appears in the range body", async () => {
    const password = "Password1!";
    const digest = sha1Upper(password);
    const suffix = digest.slice(5);
    const lookup = {
      fetchRange: vi.fn(async (prefix: string) => {
        expect(prefix).toBe(digest.slice(0, 5));
        return `${suffix}:12345\nDEADBEEFDEADBEEFDEADBEEFDEADBEEFDEAD:1\n`;
      }),
    };
    expect(await passwordIsBreached(password, lookup)).toBe(true);
    expect(lookup.fetchRange).toHaveBeenCalledOnce();
  });

  it("matches a suffix even when the range line has no count", async () => {
    const password = "Password1!";
    const suffix = sha1Upper(password).slice(5);
    const lookup = {
      fetchRange: vi.fn(async () => `${suffix}\nDEAD:1\n`),
    };
    expect(await passwordIsBreached(password, lookup)).toBe(true);
  });

  it("reports a password absent from the range body", async () => {
    const lookup = {
      fetchRange: vi.fn(async () => "AAAAAAAAAAA:1\nBBBBBBBBBBB:2\n"),
    };
    expect(await passwordIsBreached("a-unique-enough-passphrase", lookup)).toBe(false);
  });

  it("fails closed when the range lookup throws", async () => {
    const lookup = {
      fetchRange: vi.fn(async () => {
        throw new BreachedPasswordCheckFailed(new Error("offline"));
      }),
    };
    await expect(passwordIsBreached("anything-long-enough", lookup)).rejects.toBeInstanceOf(
      BreachedPasswordCheckFailed,
    );
  });
});

describe("hibpRangeLookup", () => {
  it("refuses a non-OK HTTP answer as a failed check", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 503 }));
    const lookup = hibpRangeLookup(fetchImpl as unknown as typeof fetch, 1_000);
    await expect(lookup.fetchRange("ABCDE")).rejects.toBeInstanceOf(BreachedPasswordCheckFailed);
  });

  it("returns the body on a successful range fetch", async () => {
    const fetchImpl = vi.fn(async () => new Response("FFFF:1\n", { status: 200 }));
    const lookup = hibpRangeLookup(fetchImpl as unknown as typeof fetch, 1_000);
    await expect(lookup.fetchRange("ABCDE")).resolves.toBe("FFFF:1\n");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.pwnedpasswords.com/range/ABCDE",
      expect.objectContaining({
        headers: expect.objectContaining({ "Add-Padding": "true" }),
      }),
    );
  });

  it("fails closed when fetch itself rejects", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("network down");
    });
    const lookup = hibpRangeLookup(fetchImpl as unknown as typeof fetch, 1_000);
    await expect(lookup.fetchRange("ABCDE")).rejects.toBeInstanceOf(BreachedPasswordCheckFailed);
  });
});

describe("passwordIsBreached skip flag", () => {
  it("answers false without calling out when the suite skip is set", async () => {
    const lookup = { fetchRange: vi.fn(async () => "FFFF:1\n") };
    expect(
      await passwordIsBreached("anything-long-enough", lookup, {
        MTM_SKIP_BREACHED_PASSWORD_CHECK: "1",
      }),
    ).toBe(false);
    expect(lookup.fetchRange).not.toHaveBeenCalled();
  });
});

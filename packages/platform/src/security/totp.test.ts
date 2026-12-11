import { describe, expect, it } from "vitest";
import {
  decodeTotpSecretBase32,
  encodeTotpSecretBase32,
  generateTotpSecret,
  totpAuthUri,
  totpCodeAt,
  totpStepAt,
  verifyTotpCode,
} from "./totp";
/**
 * RFC 6238 Appendix B — SHA-1 test vectors (seed = ASCII "12345678901234567890").
 */
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("TOTP", () => {
  it("generates a 20-byte secret and round-trips base32", () => {
    const generated = generateTotpSecret();
    expect(generated).toHaveLength(20);
    const raw = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef]);
    expect(decodeTotpSecretBase32(encodeTotpSecretBase32(raw)).equals(raw)).toBe(true);
    // One byte leaves leftover bits that the encoder still emits.
    expect(encodeTotpSecretBase32(Buffer.from([0xff])).length).toBeGreaterThan(0);
    expect(() => decodeTotpSecretBase32("!!!!")).toThrow(/base32/);
  });

  it("rejects a malformed code", () => {
    expect(verifyTotpCode(RFC_SECRET, "abcdef", { now: new Date(0) })).toEqual({ ok: false });
  });

  it("matches RFC 6238 SHA-1 codes", () => {
    // step = unix / 30
    // Appendix B lists 8-digit codes; authenticators use the last 6.
    expect(totpCodeAt(RFC_SECRET, 1n)).toBe("287082");
    expect(totpCodeAt(RFC_SECRET, BigInt(Math.floor(1_111_111_109 / 30)))).toBe("081804");
    expect(totpCodeAt(RFC_SECRET, BigInt(Math.floor(1_111_111_111 / 30)))).toBe("050471");
    expect(totpCodeAt(RFC_SECRET, BigInt(Math.floor(1_234_567_890 / 30)))).toBe("005924");
    expect(totpCodeAt(RFC_SECRET, BigInt(Math.floor(2_000_000_000 / 30)))).toBe("279037");
  });

  it("accepts the current window and refuses a replay of lastStep", () => {
    const now = new Date(1_111_111_111_000);
    const step = totpStepAt(now);
    const code = totpCodeAt(RFC_SECRET, step);
    expect(verifyTotpCode(RFC_SECRET, code, { now })).toEqual({ ok: true, step });
    expect(verifyTotpCode(RFC_SECRET, code, { now, lastStep: step })).toEqual({
      ok: false,
    });
  });

  it("builds an otpauth URI", () => {
    const uri = totpAuthUri(RFC_SECRET, { accountName: "ada", issuer: "MyTaxiManager" });
    expect(uri.startsWith("otpauth://totp/MyTaxiManager:ada?")).toBe(true);
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
  });
});

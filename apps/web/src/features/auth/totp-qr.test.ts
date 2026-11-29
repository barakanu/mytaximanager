import { describe, expect, it } from "vitest";
import { totpQrSvg } from "./totp-qr";

/**
 * The SVG encoder used at enrollment: a typical otpauth URI yields a QR
 * module grid wrapped as SVG, and a URI past the encoder's size limit is
 * refused.
 */

describe("totpQrSvg", () => {
  it("draws an SVG for a typical authenticator URI", () => {
    const uri =
      "otpauth://totp/MyTaxiManager:ada?secret=JBSWY3DPEHPK3PXP&issuer=MyTaxiManager&algorithm=SHA1&digits=6&period=30";
    const svg = totpQrSvg(uri);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect x="');
    expect(svg.length).toBeGreaterThan(200);
  });

  it("refuses a URI longer than the enrollment QR can hold", () => {
    expect(() => totpQrSvg("x".repeat(3000))).toThrow(/too long/);
  });
});

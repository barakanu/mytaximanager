import { describe, expect, it } from "vitest";
import {
  EMPTY_PLATFORM_PROFILE,
  invoiceIssuerOf,
  legalIdentityOf,
  operatorNotifyAddressOf,
  paymentChannelsOf,
  type PlatformProfile,
  readinessGaps,
  supportContactOf,
} from "./platform-profile";

/** How a fleet pays the platform, reaches it, and reads who sells — from what the operator wrote. */

function profile(overrides: Partial<PlatformProfile> = {}): PlatformProfile {
  return { ...EMPTY_PLATFORM_PROFILE, ...overrides };
}

describe("paymentChannelsOf", () => {
  it("reads one mobile-money account per line or per bar, and the bank's", () => {
    expect(
      paymentChannelsOf(
        profile({
          paymentMobileMoney: "Orange Money · +000 1 | Wave · +000 2\nMTN · +000 3\n",
          paymentIban: "XX00 0000",
          paymentAccountName: "Platform",
        }),
      ),
    ).toEqual({
      mobileMoney: ["Orange Money · +000 1", "Wave · +000 2", "MTN · +000 3"],
      iban: "XX00 0000",
      accountName: "Platform",
      instructions: null,
    });
  });

  it("is empty when nothing is written", () => {
    expect(paymentChannelsOf(EMPTY_PLATFORM_PROFILE)).toEqual({
      mobileMoney: [],
      iban: null,
      accountName: null,
      instructions: null,
    });
  });
});

describe("supportContactOf", () => {
  it("links a WhatsApp number by its digits", () => {
    expect(
      supportContactOf(
        profile({ supportEmail: "help@example.test", supportWhatsapp: "+000 11 22" }),
      ),
    ).toEqual({
      email: "help@example.test",
      whatsapp: "+000 11 22",
      whatsappHref: "https://wa.me/0001122",
    });
  });

  it("falls back to the legal address", () => {
    expect(supportContactOf(profile({ legalEmail: "operator@example.test" }))).toEqual({
      email: "operator@example.test",
      whatsapp: null,
      whatsappHref: null,
    });
  });
});

describe("legalIdentityOf", () => {
  it("is complete once a name, an address and a way to write are known", () => {
    expect(
      legalIdentityOf(profile({ legalName: "Platform", legalAddress: "1 Road" })).complete,
    ).toBe(false);
    expect(
      legalIdentityOf(
        profile({
          legalName: "Platform",
          legalAddress: "1 Road",
          supportEmail: "help@example.test",
        }),
      ),
    ).toEqual({
      operator: "Platform",
      email: "help@example.test",
      address: "1 Road",
      complete: true,
    });
  });
});

describe("invoiceIssuerOf", () => {
  it("prints the seller and splits VAT only under the standard regime", () => {
    const seller = profile({
      legalName: "Platform",
      legalAddress: "1 Road",
      legalEmail: "legal@example.test",
      legalSiret: "000 000 000 00000",
      vatRegime: "standard",
      vatRatePercent: 18,
    });
    expect(invoiceIssuerOf(seller)).toMatchObject({
      name: "Platform",
      siret: "000 000 000 00000",
      vatRegime: "standard",
      vatRatePercent: 18,
    });
    expect(invoiceIssuerOf({ ...seller, vatRegime: "franchise" }).vatRatePercent).toBe(0);
  });

  it("carries the French mentions only for a seller that names itself French", () => {
    const seller = profile({ legalName: "Platform", legalSiret: "RCCM XX-ABC-2026-B-00000" });
    expect(invoiceIssuerOf(seller).mentions).toBe("neutral");
    expect(invoiceIssuerOf(profile()).mentions).toBe("neutral");
    expect(invoiceIssuerOf({ ...seller, legalSiret: "000 100 008 00002" }).mentions).toBe("french");
    expect(invoiceIssuerOf({ ...seller, legalVatNumber: "FR00000100008" }).mentions).toBe("french");
  });
});

describe("operatorNotifyAddressOf", () => {
  it("is the notify address, else the legal one, else nobody", () => {
    expect(operatorNotifyAddressOf(profile({ notifyEmail: "ops@example.test" }))).toBe(
      "ops@example.test",
    );
    expect(operatorNotifyAddressOf(profile({ legalEmail: "legal@example.test" }))).toBe(
      "legal@example.test",
    );
    expect(operatorNotifyAddressOf(EMPTY_PLATFORM_PROFILE)).toBeNull();
  });
});

describe("readinessGaps", () => {
  it("names everything a new platform still lacks", () => {
    expect(readinessGaps(EMPTY_PLATFORM_PROFILE)).toEqual([
      "payment",
      "support",
      "legal",
      "notify",
    ]);
  });

  it("is empty for a platform a fleet can pay, reach and read", () => {
    expect(
      readinessGaps(
        profile({
          paymentMobileMoney: "Wave · +000 1",
          supportWhatsapp: "+000 2",
          legalName: "Platform",
          legalAddress: "1 Road",
          legalEmail: "legal@example.test",
        }),
      ),
    ).toEqual([]);
  });
});

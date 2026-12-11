import { describe, expect, it } from "vitest";
import { invoiceClauses, invoiceMentionsOf, isSiret } from "./invoice-mentions";

/**
 * Which small print an invoice carries. The numbers here are made up: zeros,
 * and a "SIREN" no register can have issued.
 */

describe("isSiret", () => {
  it("is fourteen digits that pass the Luhn check, as a whole and over the SIREN", () => {
    expect(isSiret("000 100 008 00002")).toBe(true);
    expect(isSiret("00010000800002")).toBe(true);
    expect(isSiret("000 000 000 00000")).toBe(true);
  });

  it("refuses a wrong check digit, in the establishment or in the SIREN", () => {
    expect(isSiret("000 100 008 00003")).toBe(false);
    // Fourteen digits that pass as a whole, over a SIREN that does not.
    expect(isSiret("123 456 789 00007")).toBe(false);
  });

  it("refuses another register's number, another length, and nothing", () => {
    expect(isSiret("RCCM XX-ABC-2026-B-00000")).toBe(false);
    expect(isSiret("000 100 008")).toBe(false);
    expect(isSiret("000 100 008 000020")).toBe(false);
    expect(isSiret("0001000080000A")).toBe(false);
    expect(isSiret("")).toBe(false);
    expect(isSiret(null)).toBe(false);
  });
});

describe("invoiceMentionsOf", () => {
  it("is French for a seller with a SIRET or a French VAT number", () => {
    expect(invoiceMentionsOf({ siret: "000 100 008 00002", vatNumber: null })).toBe("french");
    expect(invoiceMentionsOf({ siret: null, vatNumber: "FR 00 000100008" })).toBe("french");
    expect(invoiceMentionsOf({ siret: "RCCM 00000", vatNumber: "fr00000100008" })).toBe("french");
  });

  it("is neutral for every other seller, and for one who wrote nothing", () => {
    expect(invoiceMentionsOf({ siret: null, vatNumber: null })).toBe("neutral");
    expect(invoiceMentionsOf({ siret: "RCCM XX-ABC-2026-B-00000", vatNumber: null })).toBe(
      "neutral",
    );
    expect(invoiceMentionsOf({ siret: "0000000 0A", vatNumber: "XX000000000" })).toBe("neutral");
    // `FR` and too few digits is not a French VAT number.
    expect(invoiceMentionsOf({ siret: null, vatNumber: "FR 000 000" })).toBe("neutral");
  });
});

describe("invoiceClauses", () => {
  it("prints the French mentions, the VAT clause of the regime first", () => {
    const payment = [
      { kind: "noEarlyPaymentDiscount" },
      { kind: "latePaymentPenalties", points: 10 },
      { kind: "recoveryFee", euros: 40 },
    ];
    expect(invoiceClauses({ mentions: "french", vatRegime: "franchise" })).toEqual([
      { kind: "frenchVatFranchise" },
      ...payment,
    ]);
    expect(invoiceClauses({ mentions: "french", vatRegime: "export" })).toEqual([
      { kind: "frenchVatExport" },
      ...payment,
    ]);
    expect(invoiceClauses({ mentions: "french", vatRegime: "standard" })).toEqual([
      { kind: "frenchVatStandard" },
      ...payment,
    ]);
  });

  it("prints one neutral line for any other seller: whether the totals hold VAT", () => {
    expect(invoiceClauses({ mentions: "neutral", vatRegime: "export" })).toEqual([
      { kind: "noVatCharged" },
    ]);
    expect(invoiceClauses({ mentions: "neutral", vatRegime: "franchise" })).toEqual([
      { kind: "noVatCharged" },
    ]);
    expect(invoiceClauses({ mentions: "neutral", vatRegime: "standard" })).toEqual([
      { kind: "vatAtRateShown" },
    ]);
  });

  it("never prints a French mention, a rate or a fee for a neutral seller", () => {
    for (const vatRegime of ["franchise", "export", "standard"] as const) {
      const kinds = invoiceClauses({ mentions: "neutral", vatRegime }).map((clause) => clause.kind);
      expect(kinds.some((kind) => /french|Penalties|Fee|Discount/.test(kind))).toBe(false);
    }
  });
});

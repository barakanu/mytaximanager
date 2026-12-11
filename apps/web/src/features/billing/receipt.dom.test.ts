import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  EMPTY_PLATFORM_PROFILE,
  PaymentMethod,
  PaymentStatus,
  type PlatformProfile,
  SubscriptionPlan,
  invoiceIssuerOf,
} from "@mtm/domain";
import { renderInLocale, shownText } from "@/test/intl";
import { unmountAll } from "@/test/render";
import { Receipt, type ReceiptFacts } from "./receipt";

/**
 * The small print of a paid invoice follows the seller the operator wrote in
 * the console: the French mentions for a seller with a SIRET or a French VAT
 * number, and for every other seller one neutral line that cites no law.
 */

afterEach(unmountAll);

const PAID: ReceiptFacts = {
  receiptNumber: "FAC-2026-0001",
  status: PaymentStatus.CONFIRMED,
  fleetName: "Example Fleet",
  fleetReference: "MT-222222",
  amount: 5_000,
  currencyCode: "XOF",
  months: 1,
  plan: SubscriptionPlan.ESSENTIAL,
  method: PaymentMethod.MOBILE_MONEY,
  paidOn: new Date("2026-10-15T00:00:00.000Z"),
  payerReference: null,
  coversFrom: new Date("2026-10-16T00:00:00.000Z"),
  coversThrough: new Date("2026-11-15T00:00:00.000Z"),
  decidedAt: new Date("2026-10-15T12:00:00.000Z"),
  note: null,
};

async function receiptOf(seller: Partial<PlatformProfile>, locale: "fr" | "en" = "fr") {
  const issuer = invoiceIssuerOf({ ...EMPTY_PLATFORM_PROFILE, legalName: "Platform", ...seller });
  const view = await renderInLocale(createElement(Receipt, { receipt: PAID, issuer }), locale);
  const mentions = view.container.querySelector('[data-testid="invoice-mentions"]')!;
  return {
    whole: shownText(view.container),
    mentions: [...mentions.querySelectorAll("p")].map((line) => shownText(line)),
  };
}

describe("Receipt", () => {
  it("prints the French mentions for a seller with a SIRET", async () => {
    const { whole, mentions } = await receiptOf({
      legalSiret: "000 100 008 00002",
      vatRegime: "franchise",
    });
    expect(whole).toContain("SIRET 000 100 008 00002");
    expect(mentions).toHaveLength(4);
    expect(mentions[0]).toContain("CGI");
    expect(mentions[2]).toContain("10");
    expect(mentions[3]).toContain("40");
  });

  it("prints them for a seller with a French VAT number, by its regime", async () => {
    const { mentions } = await receiptOf({ legalVatNumber: "FR00000100008", vatRegime: "export" });
    expect(mentions).toHaveLength(4);
    expect(mentions[0]).toContain("Union européenne");
  });

  it.each(["fr", "en"] as const)(
    "prints one neutral line for any other seller, with no statute and no fee (%s)",
    async (locale) => {
      const { whole, mentions } = await receiptOf(
        { legalSiret: "RCCM XX-ABC-2026-B-00000", vatRegime: "export" },
        locale,
      );
      expect(mentions).toHaveLength(1);
      expect(whole).toContain("RCCM XX-ABC-2026-B-00000");
      expect(whole).not.toMatch(
        /SIRET|CGI|€|légal|legal rate|recouvrement|recovery|French|français/i,
      );
    },
  );

  it("says the totals hold VAT when a neutral seller charges it", async () => {
    const charged = await receiptOf({ vatRegime: "standard", vatRatePercent: 18 });
    const exempt = await receiptOf({ vatRegime: "franchise" });
    expect(charged.mentions).toHaveLength(1);
    expect(exempt.mentions).toHaveLength(1);
    expect(charged.mentions[0]).not.toBe(exempt.mentions[0]);
    expect(charged.whole).not.toMatch(/CGI|€|française/);
  });
});

import { describe, expect, it } from "vitest";
import { OPERATION, businessDayToDate, formatMoney, toBusinessDay } from "@mtm/domain";
import { createTranslator } from "@mtm/platform/i18n";
import fr from "@mtm/platform/i18n/messages/fr.json";
import type { DriverStatement, TakingsReceipt } from "@mtm/services";
import { type DriverTextWording, driverStatementText, takingsReceiptText } from "./driver-text";

/**
 * What a driver receives on WhatsApp, read against the French catalogue. The
 * separators `Intl` and the catalogue use are flattened to plain spaces, so
 * the shape of the message is what is asserted.
 */

const plain = (text: string) => text.replace(/[  ]/g, " ");
const money = (amount: number) => plain(formatMoney(amount, OPERATION.currency, "fr"));

async function frenchWording(): Promise<DriverTextWording> {
  const text = await createTranslator("fr", "driver");
  return {
    t: text,
    money: (amount) => formatMoney(amount, OPERATION.currency, "fr"),
    day: (value) =>
      new Intl.DateTimeFormat("fr", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }).format(businessDayToDate(value)),
    date: (value) =>
      new Intl.DateTimeFormat("fr", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(businessDayToDate(value)),
    reason: (reason) => fr.shortfallReasonShort[reason],
  };
}

const MONDAY = toBusinessDay("2026-09-07");
const TUESDAY = toBusinessDay("2026-09-08");

const statement: DriverStatement = {
  driver: { id: "d", name: "Alhazen" },
  fleetName: "Harbour cabs",
  phone: "+000 11 22 33",
  from: MONDAY,
  to: TUESDAY,
  days: [
    {
      day: MONDAY,
      motorcycleNumber: 3,
      amount: 6_000,
      expected: 6_000,
      type: "FULL_DAY",
      reason: null,
    },
    {
      day: TUESDAY,
      motorcycleNumber: 3,
      amount: 3_000,
      expected: 6_000,
      type: "PARTIAL",
      reason: "RAIN",
    },
  ],
  paid: 9_000,
  expected: 12_000,
  owes: { outstanding: 20_000, count: 1, advances: [] },
};

describe("driverStatementText", () => {
  it("writes a line a day, the reason of a short one, the total and what is owed", async () => {
    const text = plain(driverStatementText(statement, await frenchWording()));
    expect(text.split("\n")).toEqual([
      "Harbour cabs — relevé de Alhazen",
      "Du lun. 7 sept. au mar. 8 sept.",
      "",
      `lun. 7 sept. · moto 3 : ${money(6_000)}`,
      `mar. 8 sept. · moto 3 : ${money(3_000)} (${plain(fr.shortfallReasonShort.RAIN)})`,
      "",
      `Total versé : ${money(9_000)} sur ${money(12_000)} attendus.`,
      `Reste dû : ${money(20_000)}.`,
    ]);
  });

  it("says when there was nothing to hand over, and nothing owed", async () => {
    const text = plain(
      driverStatementText(
        { ...statement, days: [], paid: 0, expected: 0, owes: null },
        await frenchWording(),
      ),
    );
    expect(text).toContain("Aucun versement sur la période.");
    expect(text).toContain("Rien à rendre.");
  });
});

describe("takingsReceiptText", () => {
  it("names who handed over what, for which motorcycle, on which day", async () => {
    const receipt: TakingsReceipt = {
      fleetName: "Harbour cabs",
      driverName: "Alhazen",
      phone: null,
      amount: 6_000,
      motorcycleNumber: 3,
      day: MONDAY,
      owes: null,
    };
    expect(plain(takingsReceiptText(receipt, await frenchWording())).split("\n")).toEqual([
      "Harbour cabs — reçu",
      `Alhazen a versé ${money(6_000)} pour la moto 3, le lundi 7 septembre.`,
      "Rien à rendre.",
    ]);
  });
});

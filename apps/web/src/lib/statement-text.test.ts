import { describe, expect, it } from "vitest";
import {
  OPERATION,
  businessDayToDate,
  formatMoney,
  toBusinessDay,
  type BusinessDay,
} from "@mtm/domain";
import { createTranslator } from "@mtm/platform/i18n";
import fr from "@mtm/platform/i18n/messages/fr.json";
import type { MonthStatement, WeekStatement } from "@mtm/services";
import {
  type TextWording,
  dayStatementText,
  monthStatementText,
  weekStatementText,
} from "./statement-text";

/**
 * The message a partner receives, read against the French catalogue.
 *
 * `Intl` writes French figures with narrow no-break spaces and puts one before
 * the currency; the comparisons flatten those to plain spaces so the shape of
 * the text is what is asserted, not the code point of a separator. Amounts are
 * derived from `formatMoney` in the operating currency, so the file holds for
 * any fleet's terms.
 */

const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, " ");

/**
 * An amount as the message writes it, in the fleet's own currency: the figures
 * below are the fleet's minor units, and what they read as is `formatMoney`'s
 * to say, not this file's.
 */
const money = (amount: number) => plain(formatMoney(amount, OPERATION.currency, "fr"));

async function frenchWording(): Promise<TextWording> {
  const text = await createTranslator("fr", "statementText");
  const day = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("fr", { ...options, timeZone: "UTC" });
  return {
    t: text,
    money: (amount) => formatMoney(amount, OPERATION.currency, "fr"),
    percent: (value) =>
      `${new Intl.NumberFormat("fr", { maximumFractionDigits: 1 }).format(value)} %`,
    weekday: (value) => day({ weekday: "short" }).format(businessDayToDate(value)),
    date: (value) =>
      day({ day: "numeric", month: "long", year: "numeric" }).format(businessDayToDate(value)),
    range: (from, to) =>
      day({ day: "numeric", month: "long", year: "numeric" }).formatRange(
        businessDayToDate(from),
        businessDayToDate(to),
      ),
    month: (value) => day({ month: "long", year: "numeric" }).format(businessDayToDate(value)),
    reason: (reason) => fr.shortfallReason[reason],
    rider: (name) => (name.trim() ? name : fr.driver.anonymized),
  };
}

const cell = (
  day: BusinessDay,
  state: WeekStatement["rows"][number]["days"][number]["state"],
  amount = 0,
  reason: "RAIN" | "NO_DRIVER" | null = null,
) => ({
  day,
  state,
  amount,
  reason,
  standDown: state === "STOOD_DOWN" ? ("REPAIR" as const) : null,
  revenueId: state === "MISSING" || state === "STOOD_DOWN" ? null : "r",
  maintenanceShare: 0,
});

const WEEK: WeekStatement = {
  from: toBusinessDay("2026-09-21"),
  to: toBusinessDay("2026-09-27"),
  days: [
    toBusinessDay("2026-09-21"),
    toBusinessDay("2026-09-22"),
    toBusinessDay("2026-09-23"),
    toBusinessDay("2026-09-24"),
    toBusinessDay("2026-09-25"),
  ],
  rows: [
    {
      motorcycle: { id: "m1", number: 1, make: "EZE" },
      rider: { id: "d1", name: "Alhazen" },
      days: [
        cell(toBusinessDay("2026-09-21"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-22"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-23"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-24"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-25"), "RECORDED", 6_000),
      ],
      total: 30_000,
      daysWorked: 5,
      operableDays: 5,
      adjustedTarget: 30_000,
      adjustedRate: 100,
    },
    {
      motorcycle: { id: "m2", number: 2, make: "EZE" },
      rider: { id: "d2", name: "Bhaskara" },
      days: [
        cell(toBusinessDay("2026-09-21"), "NONE", 0, "RAIN"),
        cell(toBusinessDay("2026-09-22"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-23"), "RECORDED", 6_000),
        cell(toBusinessDay("2026-09-24"), "MISSING"),
        cell(toBusinessDay("2026-09-25"), "RECORDED", 6_000),
      ],
      total: 18_000,
      daysWorked: 3,
      operableDays: 5,
      adjustedTarget: 30_000,
      adjustedRate: 60,
    },
    {
      motorcycle: { id: "m5", number: 5, make: "EZE" },
      rider: null,
      days: [
        cell(toBusinessDay("2026-09-21"), "NONE", 0, "NO_DRIVER"),
        cell(toBusinessDay("2026-09-22"), "MISSING"),
        cell(toBusinessDay("2026-09-23"), "MISSING"),
        cell(toBusinessDay("2026-09-24"), "MISSING"),
        cell(toBusinessDay("2026-09-25"), "MISSING"),
      ],
      total: 0,
      daysWorked: 0,
      operableDays: 5,
      adjustedTarget: 30_000,
      adjustedRate: 0,
    },
  ],
  dayTotals: [6_000, 12_000, 12_000, 6_000, 12_000],
  actual: 48_000,
  adjustedTarget: 90_000,
  adjustedRate: 53.3,
  daysToRecord: [
    { day: toBusinessDay("2026-09-22"), operable: 3, recorded: 2, missing: 1 },
    { day: toBusinessDay("2026-09-23"), operable: 3, recorded: 2, missing: 1 },
    { day: toBusinessDay("2026-09-24"), operable: 3, recorded: 1, missing: 2 },
    { day: toBusinessDay("2026-09-25"), operable: 3, recorded: 2, missing: 1 },
  ],
  expenses: 32_500,
  expensesByCategory: [{ category: "FUEL", total: 32_500, count: 3 }],
  writtenOff: 0,
  collectedArrears: 0,
  net: 15_500,
  maintenanceSetAside: 8_000,
  cash: { cash: 40_000, maintenanceFund: 12_000, total: 52_000 },
  previous: null,
};

describe("the week as a message", () => {
  it("reads as the manager would have typed it", async () => {
    const text = plain(weekStatementText(WEEK, await frenchWording()));
    const lines = text.split("\n");

    expect(lines[0]).toMatch(/^Bilan semaine 21.25 septembre 2026$/);
    expect(lines[1]).toBe(`Moto 1 · Alhazen : 5 j · ${money(30_000)}`);
    // The rainy Monday and the Thursday nobody entered are both named, in
    // different words.
    expect(lines[2]).toBe(
      `Moto 2 · Bhaskara : 3 j · ${money(18_000)} (lun. : Pluie, jeu. : non saisi)`,
    );
    expect(lines[3]).toBe(
      "Moto 5 : 0 j · pas de chauffeur (lun. : Sans chauffeur, mar. : non saisi, mer. : non saisi, jeu. : non saisi, ven. : non saisi)",
    );
    expect(lines[4]).toBe(`Recettes : ${money(48_000)} (objectif ${money(90_000)}, 53,3 %)`);
    expect(lines[5]).toBe(`Dépenses : ${money(32_500)}`);
    expect(lines[6]).toBe(`Résultat : ${money(15_500)}`);
    expect(lines[7]).toBe(`Fonds d’entretien mis de côté : ${money(8_000)}`);
    expect(lines[8]).toBe(
      `Trésorerie fin de semaine : ${money(52_000)} (caisse ${money(40_000)}, fonds d’entretien ${money(12_000)})`,
    );
    expect(lines[9]).toBe("Journées non saisies : 5");
    expect(lines).toHaveLength(10);
  });

  it("says the cash is today's for a week still under way", async () => {
    const text = plain(
      weekStatementText({ ...WEEK, to: toBusinessDay("2026-09-25") }, await frenchWording()),
    );
    expect(text).toContain(`Trésorerie à ce jour : ${money(52_000)}`);
    expect(text).not.toContain("fin de semaine");
  });

  it("leaves the gap count out when nothing is missing", async () => {
    const text = weekStatementText({ ...WEEK, rows: [], daysToRecord: [] }, await frenchWording());
    expect(text).not.toContain("non saisies");
    expect(text.split("\n")).toHaveLength(6);
  });

  it("names an anonymised rider by the catalogue's word for one", async () => {
    const week = {
      ...WEEK,
      rows: [{ ...WEEK.rows[0]!, rider: { id: "d9", name: "" } }],
    };
    const text = plain(weekStatementText(week, await frenchWording()));
    expect(text.split("\n")[1]).toBe(`Moto 1 · ${fr.driver.anonymized} : 5 j · ${money(30_000)}`);
  });
});

const MONTH: MonthStatement = {
  month: toBusinessDay("2026-08-01"),
  from: toBusinessDay("2026-08-01"),
  to: toBusinessDay("2026-08-31"),
  takings: {
    actual: 150_000,
    adjustedTarget: 180_000,
    adjustedRate: 83.3,
    operableDays: 42,
    daysWorked: 25,
    completenessRate: 95.2,
  },
  daysToRecord: [{ day: toBusinessDay("2026-08-28"), operable: 2, recorded: 0, missing: 2 }],
  perMotorcycle: [
    {
      motorcycle: { id: "m1", number: 1, make: "EZE" },
      actual: 108_000,
      adjustedTarget: 120_000,
      adjustedRate: 90,
      daysWorked: 18,
      operableDays: 21,
      unrecordedDays: 0,
    },
  ],
  expenses: {
    total: 32_500,
    byCategory: [{ category: "FUEL", total: 32_500, count: 3 }],
    acquisitions: 0,
  },
  writtenOff: 0,
  collectedArrears: 0,
  result: 117_500,
  maintenanceSetAside: 25_000,
  cash: {
    opening: { cash: 10_000, maintenanceFund: 5_000, total: 15_000 },
    closing: { cash: 100_000, maintenanceFund: 30_000, total: 130_000 },
  },
  capital: { contributions: 300_000, payouts: 0, fleetValue: 1_000_000 },
  debts: { supplier: 60_000, advances: 0 },
  previous: null,
};

describe("the month as a message", () => {
  it("lists the motorcycles, the figures and what is still owed", async () => {
    const text = plain(monthStatementText(MONTH, await frenchWording()));
    expect(text.split("\n")).toEqual([
      "Relevé août 2026",
      `Moto 1 : 18 j sur 21 · ${money(108_000)} (90 %)`,
      `Recettes : ${money(150_000)} (objectif ${money(180_000)}, 83,3 %)`,
      `Dépenses : ${money(32_500)}`,
      `Résultat : ${money(117_500)}`,
      `Fonds d’entretien mis de côté : ${money(25_000)}`,
      `Trésorerie fin de mois : ${money(130_000)} (caisse ${money(100_000)}, fonds d’entretien ${money(30_000)})`,
      `Apports : ${money(300_000)}`,
      `Dettes : ${money(60_000)}`,
      "Journées non saisies : 2",
    ]);
  });

  it("says the cash is today's for a month still under way", async () => {
    const text = plain(
      monthStatementText({ ...MONTH, to: toBusinessDay("2026-08-14") }, await frenchWording()),
    );
    expect(text).toContain(`Trésorerie à ce jour : ${money(130_000)}`);
    expect(text).not.toContain("fin de mois");
  });
});

describe("the day as a message", () => {
  it("names every motorcycle, recorded or not, against the day's target", async () => {
    const text = plain(
      dayStatementText(
        {
          day: toBusinessDay("2026-09-25"),
          rows: [
            {
              number: 1,
              rider: { name: "Alhazen" },
              dailyTarget: 6_000,
              owed: "DUE",
              revenue: { amount: 6_000, reason: null },
            },
            {
              number: 2,
              rider: null,
              dailyTarget: 6_000,
              owed: "DUE",
              revenue: { amount: 3_000, reason: "RAIN" },
            },
            {
              number: 3,
              rider: { name: "Curie" },
              dailyTarget: 6_000,
              owed: "DUE",
              revenue: { amount: 0, reason: "RAIN" },
            },
            { number: 4, rider: null, dailyTarget: 6_000, owed: "DUE", revenue: null },
            { number: 5, rider: null, dailyTarget: 6_000, owed: "STOOD_DOWN", revenue: null },
          ],
        },
        await frenchWording(),
      ),
    );
    expect(text.split("\n")).toEqual([
      "Bilan du 25 septembre 2026",
      `Moto 1 · Alhazen : ${money(6_000)}`,
      `Moto 2 : ${money(3_000)} (Pluie)`,
      "Moto 3 · Curie : Pluie",
      "Moto 4 : non saisi",
      "Moto 5 : immobilisée",
      `Total : ${money(9_000)} sur ${money(24_000)}`,
    ]);
  });

  it("adds expenses, cash and open debts when the evening summary is handed in", async () => {
    const text = plain(
      dayStatementText(
        {
          day: toBusinessDay("2026-09-25"),
          rows: [
            {
              number: 1,
              rider: { name: "Alhazen" },
              dailyTarget: 6_000,
              owed: "DUE",
              revenue: { amount: 6_000, reason: null },
            },
          ],
          summary: {
            expenses: 2_500,
            cash: { cash: 40_000, maintenanceFund: 12_000, total: 52_000 },
            debts: { supplier: 15_000, advances: 8_000 },
          },
        },
        await frenchWording(),
      ),
    );
    expect(text.split("\n")).toEqual([
      "Bilan du 25 septembre 2026",
      `Moto 1 · Alhazen : ${money(6_000)}`,
      `Total : ${money(6_000)} sur ${money(6_000)}`,
      `Dépenses : ${money(2_500)}`,
      `Trésorerie à ce jour : ${money(52_000)} (caisse ${money(40_000)}, fonds d’entretien ${money(12_000)})`,
      `Dettes : ${money(15_000)}`,
      `Avances : ${money(8_000)}`,
    ]);
  });
});

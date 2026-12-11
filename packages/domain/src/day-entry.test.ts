import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entryRefusal, offeredShortfallReasons, suggestedEntryFor } from "./day-entry";
import { ShortfallReason, membersOf } from "./enums";
import { prepareRevenue, revenueBreaches } from "./revenue";

const TARGET = 6_000;
// Twice the target, the rate a new database starts from.
const CONFIRM_FROM = 200;
const typed = (minorUnits: number) => ({ ok: true as const, minorUnits });

describe("suggestedEntryFor", () => {
  it("offers a rider to an empty saddle, and nothing to type: the rule counts the loss", () => {
    expect(suggestedEntryFor("NO_DRIVER")).toEqual({ kind: "ASSIGN_DRIVER" });
  });

  it("offers the full day to a day that is due", () => {
    expect(suggestedEntryFor("DUE")).toEqual({ kind: "FULL_DAY" });
  });
});

describe("offeredShortfallReasons", () => {
  it("never offers the missing driver the rule already infers", () => {
    expect(offeredShortfallReasons(true)).not.toContain("NO_DRIVER");
    expect(offeredShortfallReasons(false)).not.toContain("NO_DRIVER");
  });

  it("keeps the breakdown for a day that rode and fell short", () => {
    expect(offeredShortfallReasons(true)).toEqual(
      membersOf(ShortfallReason).filter((reason) => reason !== "NO_DRIVER"),
    );
  });

  it("sends a day without takings at the garage to its declaration", () => {
    const offered = offeredShortfallReasons(false);
    expect(offered).not.toContain("BREAKDOWN");
    expect(offered).not.toContain("MAINTENANCE");
    expect(offered).toContain("RAIN");
    expect(offered).toContain("DRIVER_ABSENT");
  });
});

describe("entryRefusal", () => {
  const draft = (amount: ReturnType<typeof typed> | null) => ({ amount, reason: null, note: "" });

  it("records the full target as a full day, with nothing to ask", () => {
    expect(entryRefusal(draft(typed(TARGET)), TARGET, CONFIRM_FROM)).toEqual({
      amount: null,
      asksReason: false,
      reasonMissing: false,
      noteMissing: false,
      needsConfirmation: false,
      retention: null,
      takingsCost: null,
      entry: { amount: TARGET, type: "FULL_DAY", reason: null, note: null },
    });
  });

  it("passes on the reading's refusal, and sends a zero to the day-without-takings form", () => {
    const unreadable = { ok: false as const, messageKey: "validation.amountInteger" };
    expect(
      entryRefusal({ amount: unreadable, reason: null, note: "" }, TARGET, CONFIRM_FROM),
    ).toMatchObject({
      amount: "validation.amountInteger",
      entry: null,
    });
    expect(entryRefusal(draft(typed(0)), TARGET, CONFIRM_FROM)).toMatchObject({
      amount: "validation.zeroNeedsNoneType",
      entry: null,
    });
  });

  it("asks why a short day fell short, and records it once said", () => {
    expect(entryRefusal(draft(typed(2_500)), TARGET, CONFIRM_FROM)).toMatchObject({
      asksReason: true,
      reasonMissing: true,
      entry: null,
    });
    expect(
      entryRefusal({ amount: typed(2_500), reason: "RAIN", note: "  " }, TARGET, CONFIRM_FROM)
        .entry,
    ).toEqual({ amount: 2_500, type: "PARTIAL", reason: "RAIN", note: null });
  });

  it("asks no reason on a day that owes no target, and the writer takes it as typed", () => {
    const verdict = entryRefusal(draft(typed(2_500)), TARGET, CONFIRM_FROM, false);
    expect(verdict).toMatchObject({ asksReason: false, reasonMissing: false });
    expect(verdict.entry).toEqual({ amount: 2_500, type: "PARTIAL", reason: null, note: null });
    expect(() =>
      prepareRevenue(verdict.entry!, { dailyTarget: TARGET, maintenanceShare: 1_000 }, false),
    ).not.toThrow();
    // The same figure on a day that is due still owes a reason.
    expect(() =>
      prepareRevenue(verdict.entry!, { dailyTarget: TARGET, maintenanceShare: 1_000 }),
    ).toThrow(expect.objectContaining({ messageKey: "validation.shortfallNeedsReason" }));
  });

  it("takes an agreed half day, exactly half the target, without asking why", () => {
    expect(entryRefusal(draft(typed(TARGET / 2)), TARGET, CONFIRM_FROM)).toEqual({
      amount: null,
      asksReason: false,
      reasonMissing: false,
      noteMissing: false,
      needsConfirmation: false,
      retention: null,
      takingsCost: null,
      entry: { amount: TARGET / 2, type: "HALF_DAY", reason: null, note: null },
    });
  });

  it("asks for a second look at twice the target, without refusing it", () => {
    expect(entryRefusal(draft(typed(TARGET * 2)), TARGET, CONFIRM_FROM)).toMatchObject({
      needsConfirmation: true,
      entry: { amount: TARGET * 2, type: "FULL_DAY" },
    });
  });

  it("wants a reason for a day without takings, and a note for 'other'", () => {
    expect(entryRefusal(draft(null), TARGET, CONFIRM_FROM)).toMatchObject({
      asksReason: true,
      reasonMissing: true,
      entry: null,
    });
    expect(
      entryRefusal({ amount: null, reason: "OTHER", note: "" }, TARGET, CONFIRM_FROM),
    ).toMatchObject({
      noteMissing: true,
      entry: null,
    });
    expect(
      entryRefusal({ amount: null, reason: "OTHER", note: " flat tyre " }, TARGET, CONFIRM_FROM)
        .entry,
    ).toEqual({ amount: 0, type: "NONE", reason: "OTHER", note: "flat tyre" });
  });

  it("leaves the gap owed when the slip says the driver owes it", () => {
    const short = {
      amount: typed(4_000),
      reason: ShortfallReason.RAIN,
      note: "",
      owesArrears: true,
    };
    expect(entryRefusal(short, TARGET, CONFIRM_FROM).entry).toMatchObject({
      amount: 4_000,
      arrears: 2_000,
    });
    expect(
      entryRefusal({ ...short, owesArrears: false }, TARGET, CONFIRM_FROM).entry,
    ).not.toHaveProperty("arrears");
  });

  it("judges the day on the notes plus a cost paid before the handover", () => {
    const fuel = {
      category: "FUEL" as const,
      amount: typed(2_000),
      description: "Full tank",
    };
    // 4 000 in hand and 2 000 of fuel is the whole target: a full day, no reason.
    expect(
      entryRefusal(
        { amount: typed(4_000), reason: null, note: "", takingsCost: fuel },
        TARGET,
        CONFIRM_FROM,
      ).entry,
    ).toEqual({
      amount: TARGET,
      type: "FULL_DAY",
      reason: null,
      note: null,
      takingsCost: { category: "FUEL", amount: 2_000, description: "Full tank" },
    });
    // Still short once the fuel is counted: the gap is what remains, and it can be owed.
    expect(
      entryRefusal(
        {
          amount: typed(2_000),
          reason: "RAIN",
          note: "",
          owesArrears: true,
          takingsCost: { ...fuel, amount: typed(1_500) },
        },
        TARGET,
        CONFIRM_FROM,
      ).entry,
    ).toMatchObject({ amount: 3_500, type: "PARTIAL", arrears: 2_500 });
  });

  it("holds a cost that is not an amount, or more than the day earned", () => {
    expect(
      entryRefusal(
        {
          amount: typed(4_000),
          reason: null,
          note: "",
          takingsCost: {
            category: "FUEL",
            amount: { ok: false, messageKey: "validation.notAnAmount" },
            description: "Full tank",
          },
        },
        TARGET,
        CONFIRM_FROM,
      ),
    ).toMatchObject({ takingsCost: { messageKey: "validation.notAnAmount" }, entry: null });
    // Notes below zero are not a figure the slip types. The cost is still
    // refused, and the refusal names the takings it exceeded.
    expect(
      entryRefusal(
        {
          amount: typed(-1_000),
          reason: null,
          note: "",
          takingsCost: { category: "FUEL", amount: typed(500), description: "Full tank" },
        },
        TARGET,
        CONFIRM_FROM,
      ).takingsCost,
    ).toEqual({ messageKey: "takingsCost.exceedsTakings", params: { takings: -500 } });
  });

  it("holds a cost that does not say what it was", () => {
    expect(
      entryRefusal(
        {
          amount: typed(4_000),
          reason: null,
          note: "",
          takingsCost: { category: "FUEL", amount: typed(2_000), description: " " },
        },
        TARGET,
        CONFIRM_FROM,
      ),
    ).toMatchObject({ takingsCost: { messageKey: "common.requiredField" }, entry: null });
  });
});

describe("the slip and the writer", () => {
  // The slip states no rule of its own: what it lets through, the writer
  // takes, and what it holds back, the writer would refuse. Held against every
  // figure, reason and note, so a rule added to `revenueBreaches` reaches the
  // day's slip without being written a second time.
  const reason = fc.option(fc.constantFrom(...membersOf(ShortfallReason)), { nil: null });
  const note = fc.constantFrom("", "  ", "flat tyre");
  const figure = fc.option(fc.integer({ min: 0, max: TARGET * 3 }), { nil: null });

  it("sends only an entry the writer takes, and holds one back only when a field is owed", () => {
    fc.assert(
      fc.property(figure, reason, note, (amount, chosen, typedNote) => {
        const verdict = entryRefusal(
          { amount: amount === null ? null : typed(amount), reason: chosen, note: typedNote },
          TARGET,
          CONFIRM_FROM,
        );
        const { entry } = verdict;
        if (entry !== null) {
          expect(revenueBreaches(entry, TARGET)).toEqual([]);
          expect(() =>
            prepareRevenue(entry, { dailyTarget: TARGET, maintenanceShare: 1_000 }),
          ).not.toThrow();
        } else {
          expect(verdict.amount !== null || verdict.reasonMissing || verdict.noteMissing).toBe(
            true,
          );
        }
      }),
    );
  });
});

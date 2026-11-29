import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entryRefusal } from "./day-entry";
import type { Account } from "./enums";
import { retentionBreaches, suggestedRetention } from "./retention";
import { revenueBreaches } from "./revenue";
import { parseQueuedOperation } from "./validation/queue";
import { DEBT, MOTORCYCLE, MUTATION } from "./test/ids";

const TARGET = 6_000;
const CONFIRM_FROM = 200;
const typed = (minorUnits: number) => ({ ok: true as const, minorUnits });
const keys = (breaches: ReturnType<typeof retentionBreaches>) => breaches.map((b) => b.messageKey);

describe("retentionBreaches", () => {
  it("takes a retention that leaves takings and owes no more than the advance", () => {
    expect(
      retentionBreaches({ total: 8_000, type: "FULL_DAY", retention: 2_000, outstanding: 5_000 }),
    ).toEqual([]);
  });

  it("refuses one on a day without takings, and says only that", () => {
    expect(
      keys(retentionBreaches({ total: 0, type: "NONE", retention: 2_000, outstanding: 1_000 })),
    ).toEqual(["retention.needsTakings"]);
  });

  it("refuses a retention of nothing, and one of everything handed over", () => {
    expect(keys(retentionBreaches({ total: 8_000, type: "PARTIAL", retention: 0 }))).toEqual([
      "validation.amountPositive",
    ]);
    expect(keys(retentionBreaches({ total: 8_000, type: "PARTIAL", retention: 8_000 }))).toEqual([
      "retention.exceedsTakings",
    ]);
  });

  it("refuses more than the advance still owes, naming what it owes", () => {
    const [breach] = retentionBreaches({
      total: 9_000,
      type: "FULL_DAY",
      retention: 3_000,
      outstanding: 2_500,
    });
    expect(breach).toMatchObject({
      messageKey: "retention.exceedsOutstanding",
      params: { outstanding: 2_500 },
    });
  });
});

describe("suggestedRetention", () => {
  it("proposes the excess over the target, up to what is owed", () => {
    expect(suggestedRetention(8_000, TARGET, 5_000)).toBe(2_000);
    expect(suggestedRetention(20_000, TARGET, 5_000)).toBe(5_000);
  });

  it("proposes nothing out of a day at or below its target", () => {
    expect(suggestedRetention(TARGET, TARGET, 5_000)).toBe(0);
    expect(suggestedRetention(4_000, TARGET, 5_000)).toBe(0);
  });
});

describe("a retention on the day's slip", () => {
  const advance = (amount: number, outstanding = 5_000, account: Account = "CASH") => ({
    debtId: DEBT,
    amount: typed(amount),
    outstanding,
    account,
  });

  it("carves the retention out of the money handed over, and judges the rest as the takings", () => {
    const verdict = entryRefusal(
      { amount: typed(8_000), reason: null, note: "", retention: advance(2_000) },
      TARGET,
      CONFIRM_FROM,
    );
    expect(verdict.retention).toBeNull();
    expect(verdict.entry).toEqual({
      amount: TARGET,
      type: "FULL_DAY",
      reason: null,
      note: null,
      retention: { debtId: DEBT, amount: 2_000, account: "CASH" },
    });
  });

  it("keeps the account the repayment is sent to, not the default", () => {
    const verdict = entryRefusal(
      {
        amount: typed(8_000),
        reason: null,
        note: "",
        retention: advance(2_000, 5_000, "MAINTENANCE_FUND"),
      },
      TARGET,
      CONFIRM_FROM,
    );
    expect(verdict.entry?.retention).toEqual({
      debtId: DEBT,
      amount: 2_000,
      account: "MAINTENANCE_FUND",
    });
  });

  it("asks why when the retention leaves the day short, like any short day", () => {
    const verdict = entryRefusal(
      { amount: typed(6_000), reason: null, note: "", retention: advance(2_000) },
      TARGET,
      CONFIRM_FROM,
    );
    expect(verdict).toMatchObject({ asksReason: true, reasonMissing: true, entry: null });
  });

  it("asks for a second look at high takings, not at an advance coming back", () => {
    const verdict = entryRefusal(
      { amount: typed(14_000), reason: null, note: "", retention: advance(5_000) },
      TARGET,
      CONFIRM_FROM,
    );
    expect(verdict.needsConfirmation).toBe(false);
    expect(verdict.entry?.amount).toBe(9_000);
  });

  it("holds the slip back on a retention it cannot carve out, beside the retention", () => {
    const tooMuch = entryRefusal(
      { amount: typed(9_000), reason: null, note: "", retention: advance(3_000, 2_500) },
      TARGET,
      CONFIRM_FROM,
    );
    expect(tooMuch.retention).toEqual({
      messageKey: "retention.exceedsOutstanding",
      params: { outstanding: 2_500 },
    });
    expect(tooMuch.amount).toBeNull();
    expect(tooMuch.entry).toBeNull();

    const unreadable = entryRefusal(
      {
        amount: typed(9_000),
        reason: null,
        note: "",
        retention: {
          debtId: DEBT,
          amount: { ok: false, messageKey: "validation.amountRequired" },
          outstanding: 5_000,
          account: "CASH",
        },
      },
      TARGET,
      CONFIRM_FROM,
    );
    expect(unreadable.retention).toEqual({ messageKey: "validation.amountRequired" });
    expect(unreadable.entry).toBeNull();
  });

  it("carries none on a day without takings", () => {
    const verdict = entryRefusal(
      { amount: null, reason: "RAIN", note: "", retention: advance(1_000) },
      TARGET,
      CONFIRM_FROM,
    );
    expect(verdict.retention).toMatchObject({ messageKey: "retention.needsTakings" });
    expect(verdict.entry).toBeNull();
  });

  // What the slip lets through, the queue takes and the writer's revenue rules
  // take: the slip states no rule the server would refuse on replay.
  it("sends only what the queue's schema and the revenue's rules take", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: TARGET * 3 }),
        fc.integer({ min: -1, max: TARGET * 3 }),
        fc.integer({ min: 1, max: TARGET * 2 }),
        (total, retained, outstanding) => {
          const { entry } = entryRefusal(
            {
              amount: typed(total),
              reason: "RAIN",
              note: "",
              retention: advance(retained, outstanding),
            },
            TARGET,
            CONFIRM_FROM,
          );
          if (entry === null) return;
          expect(entry.retention).toBeDefined();
          expect(revenueBreaches(entry, TARGET)).toEqual([]);
          const { retention, ...revenue } = entry;
          const parsed = parseQueuedOperation({
            kind: "revenue_with_retention",
            payload: {
              clientMutationId: MUTATION,
              motorcycleId: MOTORCYCLE,
              date: "2026-09-07",
              ...revenue,
              retention,
            },
          });
          expect(parsed.valid).toBe(true);
        },
      ),
    );
  });
});

describe("the queue's revenue_with_retention", () => {
  const payload = {
    clientMutationId: MUTATION,
    motorcycleId: MOTORCYCLE,
    date: "2026-09-07",
    amount: TARGET,
    type: "FULL_DAY",
    retention: { debtId: DEBT, amount: 2_000, account: "CASH" },
  };

  it("keeps the retention, which a plain revenue would drop", () => {
    const parsed = parseQueuedOperation({ kind: "revenue_with_retention", payload });
    expect(parsed.valid && parsed.operation.kind === "revenue_with_retention").toBe(true);
    if (parsed.valid && parsed.operation.kind === "revenue_with_retention") {
      expect(parsed.operation.payload.retention).toEqual({
        debtId: DEBT,
        amount: 2_000,
        account: "CASH",
      });
    }
  });

  it("defaults a retention without an account to the cash box", () => {
    const parsed = parseQueuedOperation({
      kind: "revenue_with_retention",
      payload: { ...payload, retention: { debtId: DEBT, amount: 2_000 } },
    });
    expect(parsed.valid && parsed.operation.kind === "revenue_with_retention").toBe(true);
    if (parsed.valid && parsed.operation.kind === "revenue_with_retention") {
      expect(parsed.operation.payload.retention.account).toBe("CASH");
    }
  });

  it("carries a retention into the maintenance fund", () => {
    const parsed = parseQueuedOperation({
      kind: "revenue_with_retention",
      payload: {
        ...payload,
        retention: { debtId: DEBT, amount: 2_000, account: "MAINTENANCE_FUND" },
      },
    });
    expect(parsed.valid && parsed.operation.kind === "revenue_with_retention").toBe(true);
    if (parsed.valid && parsed.operation.kind === "revenue_with_retention") {
      expect(parsed.operation.payload.retention.account).toBe("MAINTENANCE_FUND");
    }
  });

  it("refuses an account the books do not keep, rather than fall back on the cash box", () => {
    const parsed = parseQueuedOperation({
      kind: "revenue_with_retention",
      payload: { ...payload, retention: { debtId: DEBT, amount: 2_000, account: "SAVINGS" } },
    });
    expect(parsed.valid).toBe(false);
  });

  it("refuses one on a day without takings, beside the retention", () => {
    const parsed = parseQueuedOperation({
      kind: "revenue_with_retention",
      payload: { ...payload, amount: 0, type: "NONE", reason: "RAIN" },
    });
    expect(parsed).toMatchObject({
      valid: false,
      fieldErrors: { retention: "retention.needsTakings" },
    });
  });
});

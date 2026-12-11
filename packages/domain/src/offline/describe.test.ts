import { describe, expect, it } from "vitest";
import {
  attachmentLabelKey,
  describeAttachment,
  describeOperation,
  detailOf,
  documentedKind,
  documents,
} from "./describe";

/**
 * A refused item, as the manager would recognise it.
 *
 * He is asked to retry it or throw it away. Neither is a fair question about
 * something shown only as "send failed".
 */

const ID = "11111111-1111-4111-8111-111111111111";

describe("describeOperation", () => {
  it("names each kind by what it is in the journal, with its amount and day", () => {
    expect(
      describeOperation({
        kind: "revenue",
        payload: { clientMutationId: ID, date: "2026-09-12", amount: 6000 },
      }),
    ).toEqual({ labelKey: "ledgerKind.REVENUE", amount: 6000, day: "2026-09-12" });
    expect(
      describeOperation({ kind: "expense", payload: { date: "2026-09-12", amount: 2500 } }),
    ).toEqual({ labelKey: "ledgerKind.EXPENSE", amount: 2500, day: "2026-09-12" });
    expect(
      describeOperation({ kind: "transfer", payload: { date: "2026-09-12", amount: 10 } }),
    ).toEqual({ labelKey: "ledgerKind.TRANSFER", amount: 10, day: "2026-09-12" });
    expect(
      describeOperation({
        kind: "cash_count",
        payload: { date: "2026-09-12", counted: 12_000, note: "short" },
      }),
    ).toEqual({ labelKey: "cashbook.queuedCount", amount: 12_000, day: "2026-09-12" });
    expect(detailOf({ kind: "cash_count", payload: { note: " short " } })).toBe("short");
    expect(
      describeOperation({ kind: "repayment", payload: { date: "2026-09-12", amount: 700 } }),
    ).toEqual({ labelKey: "ledgerKind.REPAYMENT", amount: 700, day: "2026-09-12" });
    expect(
      describeOperation({
        kind: "correct_revenue",
        payload: {
          changeReason: "recounted",
          date: "2026-09-12",
          amount: 5500,
        },
      }),
    ).toEqual({
      labelKey: "correction.queuedRevenue",
      amount: 5500,
      day: "2026-09-12",
    });
    expect(
      describeOperation({
        kind: "correct_debt",
        payload: { type: "SUPPLIER", initialAmount: 9_000, contractedOn: "2026-09-01" },
      }),
    ).toEqual({ labelKey: "debt.one", amount: 9_000, day: "2026-09-01" });
  });

  it("reads a debt by its own fields, and calls an advance an advance", () => {
    expect(
      describeOperation({
        kind: "debt",
        payload: { type: "DRIVER_LOAN", initialAmount: 50_000, contractedOn: "2026-09-01" },
      }),
    ).toEqual({ labelKey: "ledgerKind.LOAN", amount: 50_000, day: "2026-09-01" });
    expect(
      describeOperation({
        kind: "debt",
        payload: { type: "CASH_LOAN", initialAmount: 80_000, contractedOn: "2026-09-01" },
      }),
    ).toEqual({ labelKey: "debtType.CASH_LOAN", amount: 80_000, day: "2026-09-01" });
  });

  it("counts takings with a retention as the one sum handed over", () => {
    const payload = {
      date: "2026-09-12",
      amount: 6_000,
      note: "Curie",
      retention: { debtId: ID, amount: 2_000, account: "CASH" },
    };
    expect(describeOperation({ kind: "revenue_with_retention", payload })).toEqual({
      labelKey: "retention.queued",
      amount: 8_000,
      day: "2026-09-12",
    });
    expect(detailOf({ kind: "revenue_with_retention", payload })).toBe("Curie");
    // A retention whose shape cannot be read still leaves the takings named.
    expect(
      describeOperation({ kind: "revenue_with_retention", payload: { ...payload, retention: 5 } }),
    ).toMatchObject({ amount: 6_000 });
    expect(
      describeOperation({
        kind: "revenue_with_retention",
        payload: { ...payload, retention: null },
      }),
    ).toMatchObject({ amount: 6_000 });
  });

  it("counts takings with a cost as the notes that were handed over", () => {
    const payload = {
      date: "2026-09-12",
      amount: 6_000,
      note: "garage",
      takingsCost: { category: "FUEL", amount: 2_000, description: "Full tank" },
    };
    expect(describeOperation({ kind: "revenue_with_takings_cost", payload })).toEqual({
      labelKey: "takingsCost.queued",
      amount: 4_000,
      day: "2026-09-12",
    });
    expect(detailOf({ kind: "revenue_with_takings_cost", payload })).toBe("Full tank");
    expect(
      describeOperation({
        kind: "correct_revenue_with_takings_cost",
        payload,
      }),
    ).toMatchObject({ labelKey: "correction.queuedRevenue", amount: 4_000 });
    // A cost whose amount cannot be read, or that is missing, still leaves the takings named.
    expect(
      describeOperation({
        kind: "revenue_with_takings_cost",
        payload: { ...payload, takingsCost: { description: "Full tank" } },
      }),
    ).toMatchObject({ amount: 6_000 });
    expect(
      describeOperation({
        kind: "revenue_with_takings_cost",
        payload: { date: "2026-09-12", amount: 6_000 },
      }),
    ).toMatchObject({ amount: 6_000 });
    // Takings that cannot be read leave no figure.
    expect(
      describeOperation({
        kind: "revenue_with_takings_cost",
        payload: { date: "2026-09-12", amount: "6000", takingsCost: { amount: 2_000 } },
      }),
    ).toMatchObject({ amount: null });
    // No cost, a list, or words that are not a description fall through to the note.
    expect(
      detailOf({
        kind: "revenue_with_takings_cost",
        payload: { ...payload, takingsCost: null },
      }),
    ).toBe("garage");
    expect(
      detailOf({ kind: "revenue_with_takings_cost", payload: { ...payload, takingsCost: [] } }),
    ).toBe("garage");
    expect(
      detailOf({
        kind: "revenue_with_takings_cost",
        payload: { ...payload, takingsCost: { description: 5 } },
      }),
    ).toBe("garage");
    expect(
      detailOf({
        kind: "correct_revenue_with_takings_cost",
        payload: { ...payload, takingsCost: { description: "  " }, changeReason: "recounted" },
      }),
    ).toBe("recounted");
  });

  it("describes what it can of an item whose shape an older release wrote", () => {
    expect(describeOperation({ kind: "revenue", payload: { amount: "6000" } })).toEqual({
      labelKey: "ledgerKind.REVENUE",
      amount: null,
      day: null,
    });
    expect(describeOperation({ kind: "retired-kind", payload: null })).toEqual({
      labelKey: "sync.failed",
      amount: null,
      day: null,
    });
  });

  it("shows no day for one shaped like a date that does not exist, rather than throwing", () => {
    expect(
      describeOperation({ kind: "expense", payload: { date: "2026-02-30", amount: 2500 } }),
    ).toEqual({ labelKey: "ledgerKind.EXPENSE", amount: 2500, day: null });
    expect(describeAttachment({ day: "2026-13-01", contentType: "image/jpeg" }).day).toBeNull();
  });
});

describe("detailOf", () => {
  it("gives the words typed with each kind, and nothing when there were none", () => {
    expect(detailOf({ kind: "expense", payload: { description: " Fuel, pump 2 " } })).toBe(
      "Fuel, pump 2",
    );
    expect(detailOf({ kind: "expense", payload: { description: "", supplier: "Garage" } })).toBe(
      "Garage",
    );
    expect(detailOf({ kind: "transfer", payload: { label: "Top-up" } })).toBe("Top-up");
    expect(detailOf({ kind: "debt", payload: { counterparty: null, description: "Tyres" } })).toBe(
      "Tyres",
    );
    expect(detailOf({ kind: "repayment", payload: { note: null } })).toBeNull();
    expect(detailOf({ kind: "retired-kind", payload: { note: "x" } })).toBeNull();
    expect(detailOf({ kind: "revenue", payload: null })).toBeNull();
  });
});

describe("describeAttachment", () => {
  it("names a photograph by what it is and the day it documents", () => {
    expect(describeAttachment({ day: "2026-09-12", contentType: "image/jpeg" })).toEqual({
      labelKey: "attachment.photo",
      amount: null,
      day: "2026-09-12",
    });
    expect(describeAttachment({ day: "2026-09-12", contentType: "application/pdf" })).toEqual({
      labelKey: "attachment.pdf",
      amount: null,
      day: "2026-09-12",
    });
  });

  it("still calls an attachment an attachment when its type is not known", () => {
    expect(describeAttachment({ day: "2026-09-12" })).toEqual({
      labelKey: "attachment.one",
      amount: null,
      day: "2026-09-12",
    });
    expect(attachmentLabelKey("text/plain")).toBe("attachment.one");
    expect(attachmentLabelKey(undefined)).toBe("attachment.one");
  });
});

describe("documentedKind", () => {
  it("says which screen of entries lists a photograph", () => {
    expect(documentedKind({ expenseId: ID })).toBe("expense");
    expect(documentedKind({ revenueId: ID })).toBe("revenue");
  });

  it("claims no screen of entries for other records, or a subject that is not one", () => {
    for (const subject of [
      { motorcycleId: ID },
      { driverId: ID },
      { contributionId: ID },
      { expenseId: ID, revenueId: ID },
      {},
      null,
      "expenseId",
    ]) {
      expect(documentedKind(subject)).toBeNull();
    }
  });
});

describe("documents", () => {
  it("matches a photograph to exactly the record it names", () => {
    const photo = { subject: { expenseId: ID } };
    expect(documents(photo, { expenseId: ID })).toBe(true);
    expect(documents(photo, { expenseId: "22222222-2222-4222-8222-222222222222" })).toBe(false);
    expect(documents(photo, { revenueId: ID })).toBe(false);
    expect(documents(photo, { expenseId: ID, revenueId: ID })).toBe(false);
  });
});

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderInLocale } from "@/test/intl";
import { toBusinessDay } from "@mtm/domain";
import type { DayRow } from "@/features/today/day-row";
import { useEntryForm } from "./use-entry-form";

/**
 * One motorcycle's slip: what it records, what it refuses, and what it keeps.
 *
 * The rules themselves are the domain's (`entryRefusal`, tested there); these
 * prove the slip applies them — nothing leaves while a field is owed, a
 * figure worth a second look asks for one, and what was typed survives a
 * refusal and is cleared only once the entry is kept.
 */

const ROW: DayRow = {
  motorcycleId: "0192f3a4-5b6c-7d8e-9f01-23456789abcd",
  number: 7,
  make: "Boxer",
  status: "ACTIVE",
  dailyTarget: 6_000,
  owed: { kind: "DUE" },
  driver: { name: "Lise Meitner" },
  recorded: null,
  repaidApart: 0,
  advances: [],
  uninsured: false,
  uncoveredRider: false,
};

/** The slip, mounted as a page holds it: inside the locale and the fleet's terms. */
async function slip(kept = true, row: DayRow = ROW) {
  const onRecord = vi.fn(async () => kept);
  const result = { current: undefined as unknown as ReturnType<typeof useEntryForm> };
  function Probe() {
    result.current = useEntryForm({ row, state: { kind: "open", refusal: null }, onRecord });
    return null;
  }
  await renderInLocale(createElement(Probe), "fr");
  return { onRecord, slip: () => result.current };
}

describe("the day's slip", () => {
  it("records the target as a full day, and clears once the entry is kept", async () => {
    const { onRecord, slip: current } = await slip();
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("6000"));
    await act(async () => current().save());

    expect(onRecord).toHaveBeenCalledWith(
      { amount: 6_000, type: "FULL_DAY", reason: null, note: null },
      "amount",
    );
    expect(current().mode).toBe("idle");
    expect(current().amount).toBe("");
  });

  it("sends nothing short of the target until a reason is chosen", async () => {
    const { onRecord, slip: current } = await slip();
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("2500"));
    await act(async () => current().save());

    expect(onRecord).not.toHaveBeenCalled();
    expect(current().needsReason).toBe(true);
    expect(current().reasonMissing).toBe(true);

    await act(async () => current().setReason("RAIN"));
    await act(async () => current().save());
    expect(onRecord).toHaveBeenCalledWith(
      { amount: 2_500, type: "PARTIAL", reason: "RAIN", note: null },
      "amount",
    );
  });

  it("sends an agreed half day, exactly half the target, with no reason asked", async () => {
    const { onRecord, slip: current } = await slip();
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("3000"));
    await act(async () => current().save());

    expect(current().needsReason).toBe(false);
    expect(onRecord).toHaveBeenCalledWith(
      { amount: 3_000, type: "HALF_DAY", reason: null, note: null },
      "amount",
    );
  });

  it("asks for a second look at twice the target, and a new figure asks again", async () => {
    const { onRecord, slip: current } = await slip();
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("12000"));
    await act(async () => current().save());

    expect(onRecord).not.toHaveBeenCalled();
    expect(current().confirming).toBe(true);

    await act(async () => current().typeAmount("13000"));
    expect(current().confirming).toBe(false);
    await act(async () => current().save());
    await act(async () => current().save());
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onRecord).toHaveBeenCalledWith(expect.objectContaining({ amount: 13_000 }), "amount");
  });

  it("keeps what was typed when the entry is refused", async () => {
    const { onRecord, slip: current } = await slip(false);
    await act(async () => current().setMode("none"));
    await act(async () => current().setReason("OTHER"));
    await act(async () => current().save());

    // "Other" says what it was, or nothing leaves.
    expect(onRecord).not.toHaveBeenCalled();
    expect(current().noteMissing).toBe(true);

    await act(async () => current().setNote("flat tyre"));
    await act(async () => current().save());
    expect(onRecord).toHaveBeenCalledWith(
      { amount: 0, type: "NONE", reason: "OTHER", note: "flat tyre" },
      "none",
    );
    expect(current().mode).toBe("none");
    expect(current().note).toBe("flat tyre");
  });

  it("says nothing of an empty amount until Save is tapped", async () => {
    const { slip: current } = await slip();
    await act(async () => current().setMode("amount"));
    expect(current().amountRefusal).toBeNull();

    await act(async () => current().save());
    expect(current().amountRefusal).toBe("common.requiredField");
  });
});

describe("the slip of a driver who owes an advance", () => {
  const OLDER = "0192f3a4-5b6c-7d8e-9f01-000000000001";
  const NEWER = "0192f3a4-5b6c-7d8e-9f01-000000000002";
  const OWING: DayRow = {
    ...ROW,
    advances: [
      { debtId: OLDER, kind: "ADVANCE", outstanding: 3_000, openedOn: toBusinessDay("2026-08-01") },
      {
        debtId: NEWER,
        kind: "ADVANCE",
        outstanding: 10_000,
        openedOn: toBusinessDay("2026-09-01"),
      },
    ],
  };

  it("proposes the excess over the target, capped at the oldest advance, and sends both", async () => {
    const { onRecord, slip: current } = await slip(true, OWING);
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("10000"));
    expect(current().retention.open).toBe(false);
    expect(current().retention.owed).toBe(13_000);

    await act(async () => current().retention.setOpen(true));
    expect(current().retention.text).toBe("3000");
    expect(current().retention.split).toEqual({ takings: 7_000, retention: 3_000 });

    await act(async () => current().save());
    expect(onRecord).toHaveBeenCalledWith(
      {
        amount: 7_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
        retention: { debtId: OLDER, amount: 3_000, account: "CASH" },
      },
      "amount",
    );
    // Kept: the section folds with the rest of the slip.
    expect(current().retention.open).toBe(false);
  });

  it("collects the advance chosen, the figure typed, and refuses more than it owes", async () => {
    const { onRecord, slip: current } = await slip(true, OWING);
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("9000"));
    await act(async () => current().retention.setOpen(true));
    await act(async () => current().retention.type("4000"));

    expect(current().retention.refusal).toEqual({
      key: "retention.exceedsOutstanding",
      params: { outstanding: 3_000 },
    });
    await act(async () => current().save());
    expect(onRecord).not.toHaveBeenCalled();

    await act(async () => current().retention.choose(NEWER));
    expect(current().retention.refusal).toBeNull();
    // What is left is short of the target: it says why, like any short day.
    await act(async () => current().setReason("RAIN"));
    await act(async () => current().save());
    expect(onRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 5_000,
        retention: { debtId: NEWER, amount: 4_000, account: "CASH" },
      }),
      "amount",
    );
  });

  it("sends the account the manager chose, and goes back to the cash box once the slip is kept", async () => {
    const { onRecord, slip: current } = await slip(true, OWING);
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("10000"));
    await act(async () => current().retention.setOpen(true));
    expect(current().retention.account).toBe("CASH");

    // A value that is no account leaves the choice where it was.
    await act(async () => current().retention.setAccount("SAVINGS"));
    expect(current().retention.account).toBe("CASH");

    await act(async () => current().retention.setAccount("MAINTENANCE_FUND"));
    expect(current().retention.account).toBe("MAINTENANCE_FUND");
    await act(async () => current().save());

    expect(onRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        retention: { debtId: OLDER, amount: 3_000, account: "MAINTENANCE_FUND" },
      }),
      "amount",
    );
    expect(current().retention.account).toBe("CASH");
  });

  it("sends the takings alone once the section is closed", async () => {
    const { onRecord, slip: current } = await slip(true, OWING);
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("8000"));
    await act(async () => current().retention.setOpen(true));
    await act(async () => current().retention.setOpen(false));
    await act(async () => current().save());

    expect(onRecord).toHaveBeenCalledWith(
      { amount: 8_000, type: "FULL_DAY", reason: null, note: null },
      "amount",
    );
  });

  it("asks for the retention's figure once Save is tapped with it empty", async () => {
    const { onRecord, slip: current } = await slip(true, OWING);
    await act(async () => current().setMode("amount"));
    await act(async () => current().typeAmount("6000"));
    await act(async () => current().retention.setOpen(true));
    // Nothing above the target: nothing proposed, and nothing said yet.
    expect(current().retention.text).toBe("");
    expect(current().retention.refusal).toBeNull();

    await act(async () => current().save());
    expect(onRecord).not.toHaveBeenCalled();
    expect(current().retention.refusal).toEqual({ key: "common.requiredField" });
  });
});

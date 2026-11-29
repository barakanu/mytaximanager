import { describe, expect, it } from "vitest";
import {
  FleetStatus,
  LEGACY_FLEET_ID,
  fleetCanWrite,
  isKnownCurrency,
  shouldRemindPaidThroughEnding,
  shouldRemindTrialEnding,
  signupOperationSeed,
  subscriptionNudge,
  trialEndsAt,
  utcCalendarDaysUntil,
} from "./index";

describe("trialEndsAt", () => {
  it("ends thirty days after the start", () => {
    const from = new Date("2026-10-01T12:00:00.000Z");
    expect(trialEndsAt(from).toISOString()).toBe("2026-10-31T12:00:00.000Z");
  });
});

describe("fleetCanWrite", () => {
  const now = new Date("2026-10-14T12:00:00.000Z");

  it("allows a trial that has not ended", () => {
    expect(
      fleetCanWrite(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-20T00:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toBe(true);
  });

  it("refuses a trial that has ended", () => {
    expect(
      fleetCanWrite(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-01T00:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toBe(false);
  });

  it("allows an active fleet paid through today", () => {
    expect(
      fleetCanWrite(
        {
          status: FleetStatus.ACTIVE,
          trialEndsAt: null,
          paidThroughOn: new Date("2026-10-14T00:00:00.000Z"),
        },
        now,
      ),
    ).toBe(true);
  });

  it("allows an active fleet with no paid-through date", () => {
    expect(
      fleetCanWrite({ status: FleetStatus.ACTIVE, trialEndsAt: null, paidThroughOn: null }, now),
    ).toBe(true);
  });

  it("refuses an active fleet past its paid-through day", () => {
    expect(
      fleetCanWrite(
        {
          status: FleetStatus.ACTIVE,
          trialEndsAt: null,
          paidThroughOn: new Date("2026-10-01T00:00:00.000Z"),
        },
        now,
      ),
    ).toBe(false);
  });

  it("refuses a suspended fleet", () => {
    expect(
      fleetCanWrite({ status: FleetStatus.SUSPENDED, trialEndsAt: null, paidThroughOn: null }, now),
    ).toBe(false);
  });
});

describe("signupOperationSeed", () => {
  it("builds terms for a known currency and zone", () => {
    const seed = signupOperationSeed({ timeZone: "Africa/Abidjan", currencyCode: "XOF" });
    expect(seed.currency.code).toBe("XOF");
    expect(seed.timeZone).toBe("Africa/Abidjan");
    expect(seed.defaultDailyTarget).toBeGreaterThan(0);
  });

  it("starts the day's target from what its currency commonly pays", () => {
    expect(signupOperationSeed({ timeZone: "UTC", currencyCode: "XOF" }).defaultDailyTarget).toBe(
      5_000,
    );
    expect(signupOperationSeed({ timeZone: "UTC", currencyCode: "XAF" }).defaultDailyTarget).toBe(
      5_000,
    );
    // Minor units of a currency with cents.
    expect(signupOperationSeed({ timeZone: "UTC", currencyCode: "EUR" }).defaultDailyTarget).toBe(
      1_000,
    );
    // A currency the table does not name starts from a round figure.
    expect(signupOperationSeed({ timeZone: "UTC", currencyCode: "KES" }).defaultDailyTarget).toBe(
      6_000,
    );
  });

  it("starts every weekday so the first evening always owes a taking", () => {
    expect(signupOperationSeed({ timeZone: "UTC", currencyCode: "XOF" }).workingDays).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });
});

describe("isKnownCurrency", () => {
  it("accepts XOF and refuses nonsense", () => {
    expect(isKnownCurrency("XOF")).toBe(true);
    expect(isKnownCurrency("ZZZ")).toBe(false);
  });
});

describe("billing constants", () => {
  it("names the legacy fleet", () => {
    expect(LEGACY_FLEET_ID).toMatch(/^00000000-0000-7000-8000-/);
  });
});

describe("utcCalendarDaysUntil", () => {
  it("counts whole UTC days ahead and behind", () => {
    const now = new Date("2026-10-14T18:00:00.000Z");
    expect(utcCalendarDaysUntil(new Date("2026-10-17T01:00:00.000Z"), now)).toBe(3);
    expect(utcCalendarDaysUntil(new Date("2026-10-14T23:00:00.000Z"), now)).toBe(0);
    expect(utcCalendarDaysUntil(new Date("2026-10-13T00:00:00.000Z"), now)).toBe(-1);
  });
});

describe("billing reminder days", () => {
  const now = new Date("2026-10-14T12:00:00.000Z");

  it("nudges three days before and on the trial end day", () => {
    expect(shouldRemindTrialEnding(new Date("2026-10-17T12:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindTrialEnding(new Date("2026-10-14T12:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindTrialEnding(new Date("2026-10-16T12:00:00.000Z"), now)).toBe(false);
    // Three and ten days after it ran out, and not on the days between.
    expect(shouldRemindTrialEnding(new Date("2026-10-11T12:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindTrialEnding(new Date("2026-10-04T12:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindTrialEnding(new Date("2026-10-09T12:00:00.000Z"), now)).toBe(false);
  });

  it("nudges seven days before and on the paid-through day", () => {
    expect(shouldRemindPaidThroughEnding(new Date("2026-10-21T00:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindPaidThroughEnding(new Date("2026-10-14T00:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindPaidThroughEnding(new Date("2026-10-15T00:00:00.000Z"), now)).toBe(false);
    expect(shouldRemindPaidThroughEnding(new Date("2026-10-11T00:00:00.000Z"), now)).toBe(true);
    expect(shouldRemindPaidThroughEnding(new Date("2026-10-04T00:00:00.000Z"), now)).toBe(true);
  });
});

describe("subscriptionNudge", () => {
  const now = new Date("2026-10-14T12:00:00.000Z");

  it("stays quiet while more than a week of trial remains", () => {
    expect(
      subscriptionNudge(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-22T00:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toBeNull();
  });

  it("names the trial once a week or less remains, including the last day", () => {
    expect(
      subscriptionNudge(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-21T00:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toEqual({ kind: "trial", days: 7 });
    expect(
      subscriptionNudge(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-14T18:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toEqual({ kind: "trial", days: 0 });
  });

  it("names a renewal in the last week and stays quiet when writing is already closed", () => {
    expect(
      subscriptionNudge(
        {
          status: FleetStatus.ACTIVE,
          trialEndsAt: null,
          paidThroughOn: new Date("2026-10-16T00:00:00.000Z"),
        },
        now,
      ),
    ).toEqual({ kind: "renewal", days: 2 });
    expect(
      subscriptionNudge(
        {
          status: FleetStatus.TRIAL,
          trialEndsAt: new Date("2026-10-01T00:00:00.000Z"),
          paidThroughOn: null,
        },
        now,
      ),
    ).toBeNull();
    expect(
      subscriptionNudge(
        { status: FleetStatus.ACTIVE, trialEndsAt: null, paidThroughOn: null },
        now,
      ),
    ).toBeNull();
  });
});

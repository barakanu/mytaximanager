import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { cashCountInputSchema, correctCashCountInputSchema } from "./cash-count";
import {
  correctDriverInputSchema,
  correctMotorcycleInputSchema,
  correctPaperInputSchema,
  correctDriverPaperInputSchema,
  driverInputSchema,
  driverPaperInputSchema,
  endAssignmentInputSchema,
  motorcycleInputSchema,
  newDriverInputSchema,
  newMotorcycleInputSchema,
} from "./fleet";
import {
  accountInputSchema,
  membershipGrantSchema,
  erasureInputSchema,
  localeChoiceSchema,
  managedProfileInputSchema,
  passwordChangeSchema,
  pinSchema,
  passkeyRemoveSchema,
  totpCodeSchema,
  pinSetupSchema,
  profileInputSchema,
  signInSchema,
  usernameSchema,
} from "./identity";
import {
  adjustmentInputSchema,
  contributionInputSchema,
  debtDetailsInputSchema,
  debtInputSchema,
  expenseDetailsInputSchema,
  expenseInputSchema,
  payoutInputSchema,
  repaymentInputSchema,
  revenueInputSchema,
  saleInputSchema,
  transferInputSchema,
  voidInputSchema,
} from "./money";
import { fieldMessageKeys, idInputSchema, isCatalogueKey } from "./primitives";
import {
  correctStandDownInputSchema,
  correctSuspensionInputSchema,
  endPeriodInputSchema,
  returnToServiceInputSchema,
  standDownInputSchema,
  suspensionInputSchema,
  workingWeekInputSchema,
} from "./periods";
import { queuedOperationSchema, syncBatchSchema } from "./queue";
import {
  alertWindowsSchema,
  languageAndMailSchema,
  activityStartSchema,
  operatingDefaultsSchema,
  operatingStructureSchema,
  periodClosingInputSchema,
  reminderTimesSchema,
  reportThresholdsSchema,
} from "./settings";
import { taskInputSchema, taskUpdateInputSchema } from "./tasks";
import { MAX_PLAUSIBLE_AMOUNT } from "../money/amount";

describe("the messages that leave this module", () => {
  /**
   * Every schema a form or the sync endpoint parses.
   *
   * The header of `primitives.ts` promises that nothing but a catalogue key
   * ever leaves here. Zod words a leaf that carries no message of its own in
   * English, next-intl finds no such key and echoes the sentence, and a
   * manager reading a French screen meets "Too small: expected number to be
   * >=1". This table is what holds the promise: a leaf added without a key is
   * caught here rather than on a phone.
   */
  const SCHEMAS: ReadonlyArray<readonly [string, z.ZodType]> = [
    ["revenueInputSchema", revenueInputSchema],
    ["voidInputSchema", voidInputSchema],
    ["expenseInputSchema", expenseInputSchema],
    ["expenseDetailsInputSchema", expenseDetailsInputSchema],
    ["contributionInputSchema", contributionInputSchema],
    ["saleInputSchema", saleInputSchema],
    ["payoutInputSchema", payoutInputSchema],
    ["debtInputSchema", debtInputSchema],
    ["debtDetailsInputSchema", debtDetailsInputSchema],
    ["repaymentInputSchema", repaymentInputSchema],
    ["adjustmentInputSchema", adjustmentInputSchema],
    ["transferInputSchema", transferInputSchema],
    ["cashCountInputSchema", cashCountInputSchema],
    ["correctCashCountInputSchema", correctCashCountInputSchema],
    ["motorcycleInputSchema", motorcycleInputSchema],
    ["newMotorcycleInputSchema", newMotorcycleInputSchema],
    ["correctMotorcycleInputSchema", correctMotorcycleInputSchema],
    ["driverInputSchema", driverInputSchema],
    ["newDriverInputSchema", newDriverInputSchema],
    ["correctDriverInputSchema", correctDriverInputSchema],
    ["correctPaperInputSchema", correctPaperInputSchema],
    ["driverPaperInputSchema", driverPaperInputSchema],
    ["correctDriverPaperInputSchema", correctDriverPaperInputSchema],
    ["endAssignmentInputSchema", endAssignmentInputSchema],
    ["taskInputSchema", taskInputSchema],
    ["taskUpdateInputSchema", taskUpdateInputSchema],
    ["signInSchema", signInSchema],
    ["usernameSchema", usernameSchema],
    ["pinSchema", pinSchema],
    ["pinSetupSchema", pinSetupSchema],
    ["passkeyRemoveSchema", passkeyRemoveSchema],
    // totpRemoveSchema is intentionally empty: step-up lives on the session.
    ["totpCodeSchema", totpCodeSchema],
    ["accountInputSchema", accountInputSchema(["fr", "en"])],
    ["membershipGrantSchema", membershipGrantSchema],
    ["profileInputSchema", profileInputSchema],
    ["managedProfileInputSchema", managedProfileInputSchema],
    ["operatingDefaultsSchema", operatingDefaultsSchema],
    ["operatingStructureSchema", operatingStructureSchema],
    ["activityStartSchema", activityStartSchema],
    ["reminderTimesSchema", reminderTimesSchema],
    ["alertWindowsSchema", alertWindowsSchema],
    ["reportThresholdsSchema", reportThresholdsSchema],
    ["languageAndMailSchema", languageAndMailSchema(["fr", "en"])],
    ["passwordChangeSchema", passwordChangeSchema],
    ["periodClosingInputSchema", periodClosingInputSchema],
    ["idInputSchema", idInputSchema],
    ["erasureInputSchema", erasureInputSchema],
    ["localeChoiceSchema", localeChoiceSchema(["fr", "en"])],
    ["standDownInputSchema", standDownInputSchema],
    ["correctStandDownInputSchema", correctStandDownInputSchema],
    ["returnToServiceInputSchema", returnToServiceInputSchema],
    ["endPeriodInputSchema", endPeriodInputSchema],
    ["suspensionInputSchema", suspensionInputSchema],
    ["correctSuspensionInputSchema", correctSuspensionInputSchema],
    ["workingWeekInputSchema", workingWeekInputSchema],
    ["queuedOperationSchema", queuedOperationSchema],
    ["syncBatchSchema", syncBatchSchema],
  ];

  /** One payload holding every field name at a value its schema refuses. */
  const REFUSED = {
    clientMutationId: "not-a-uuid",
    id: "not-a-uuid",
    motorcycleId: "not-a-uuid",
    partnerId: "not-a-uuid",
    driverId: "not-a-uuid",
    riderId: "not-a-uuid",
    debtId: "not-a-uuid",
    standDownId: "not-a-uuid",
    date: "yesterday",
    contractedOn: "yesterday",
    dueOn: "yesterday",
    acquiredOn: "yesterday",
    enteredServiceOn: "yesterday",
    leftServiceOn: "yesterday",
    joinedOn: "yesterday",
    leftOn: "yesterday",
    startsOn: "yesterday",
    endsOn: "yesterday",
    backOn: "yesterday",
    termsFrom: "yesterday",
    completeTask: "yes",
    taskTitle: "   ",
    changeReason: "   ",
    monday: "HOLIDAY",
    through: "yesterday",
    activityStartsOn: "yesterday",
    amount: -1,
    counted: -1,
    initialAmount: 0,
    purchasePrice: MAX_PLAUSIBLE_AMOUNT + 1,
    foreignAmount: 0,
    foreignFees: -1,
    number: 0,
    dailyTarget: 0,
    maintenanceShare: 2_000_000,
    defaultDailyTarget: 0,
    defaultMaintenanceShare: 2_000_000,
    make: "   ",
    model: "x".repeat(201),
    plate: "x".repeat(201),
    name: "   ",
    description: "   ",
    supplier: "x".repeat(201),
    counterparty: "   ",
    reference: "x".repeat(201),
    purpose: "x".repeat(201),
    label: "   ",
    reason: "   ",
    title: "   ",
    recurrence: "DAILY",
    note: "x".repeat(2001),
    notes: "x".repeat(2001),
    identifier: "",
    username: "a",
    email: "not-an-address",
    password: "short",
    current: "",
    next: "short",
    confirmation: "something else",
    pin: "0000",
    locale: "franglais",
    role: "EMPEROR",
    type: "NOT_A_TYPE",
    category: "NOT_A_CATEGORY",
    status: "NOT_A_STATUS",
    account: "NOT_AN_ACCOUNT",
    direction: "SIDEWAYS",
    from: "NOT_AN_ACCOUNT",
    to: "NOT_AN_ACCOUNT",
    hasLicence: "yes",
    acknowledged: false,
    operations: [],
    missingRevenueRemindAt: "25:00",
    overdueDebtsRemindAt: "7h",
    fleetAttentionRemindAt: "",
    paperWarningDays: 400,
    expectedPaperKinds: ["PASSPORT"],
    expectedDriverPaperKinds: ["PASSPORT"],
    taskSoonDays: 0,
    debtSoonDays: 91,
    catchUpDays: 1.5,
    repairBillDays: -1,
    targetMetRate: 0,
    completenessGoodFrom: 101,
    completenessFairFrom: -1,
    completenessPoorFrom: 50.5,
    paybackHorizonWeeks: 0,
    confirmTakingsFromRate: 100,
    defaultLocale: "xx",
    mailSenderName: "<evil>",
    timeZone: "Mars/Olympus",
    currencyCode: "euro",
    minorUnitExponent: 9,
    pegged: true,
    foreignCurrencyCode: "EURO",
    foreignMinorUnitExponent: -1,
    pegRate: "0",
  };

  it.each(SCHEMAS)("%s answers in the catalogue's words, never Zod's", (name, schema) => {
    for (const payload of [{}, REFUSED]) {
      const parsed = schema.safeParse(payload);
      expect(parsed.success).toBe(false);
      if (parsed.success) continue;

      const keys = Object.values(fieldMessageKeys(parsed.error));
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(isCatalogueKey(key), `${name} answered with the sentence "${key}"`).toBe(true);
      }
    }
  });

  it("says plainly that it has nothing better to say", () => {
    // A fleet number out of range is refused by a leaf with no key of its own,
    // and a generic sentence in the reader's language beats an exact one in
    // somebody else's.
    const parsed = motorcycleInputSchema.safeParse({ ...REFUSED, number: 0 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).number).toBe("errors.INVALID_INPUT");
    }
  });

  it("names a blank line and a one-letter handle for what they are", () => {
    // Both shapes of an empty field: what a person leaves blank, and what the
    // form reader hands on once it has trimmed that blank to nothing.
    for (const make of ["   ", null]) {
      const parsed = motorcycleInputSchema.safeParse({ ...REFUSED, make });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(fieldMessageKeys(parsed.error).make).toBe("common.requiredField");
      }
    }

    const overlong = motorcycleInputSchema.safeParse({ ...REFUSED, make: "x".repeat(201) });
    expect(overlong.success).toBe(false);
    if (!overlong.success) {
      expect(fieldMessageKeys(overlong.error).make).toBe("validation.textTooLong");
    }

    const username = usernameSchema.safeParse("a");
    expect(username.success).toBe(false);
    if (!username.success) {
      expect(fieldMessageKeys(username.error)._).toBe("validation.usernameFormat");
    }
  });

  it("refuses the two daily figures as the money they are", () => {
    const parsed = operatingDefaultsSchema.safeParse({
      defaultDailyTarget: 0,
      defaultMaintenanceShare: 2_000_000,
      reason: "bad figures",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const keys = fieldMessageKeys(parsed.error);
      expect(keys.defaultDailyTarget).toBe("validation.amountPositive");
      expect(keys.defaultMaintenanceShare).toBe("validation.amountTooLarge");
    }
  });
});

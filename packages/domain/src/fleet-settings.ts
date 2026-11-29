import { addDays } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import type { RuleBreach } from "./errors";
import { DEFAULT_PAPER_WARNING_DAYS, PAPER_KINDS, PaperKind } from "./papers";
import { DRIVER_PAPER_KINDS, type DriverPaperKind } from "./driver-papers";

/**
 * What a manager tunes about how the application reminds, warns and colours.
 *
 * None of it is a rule of the books: nothing is recorded or refused by these
 * figures, only asked about, flagged or painted. They were literals in the
 * code — the 19:00 reminder, the thirty days before a paper runs out, the
 * seven after which a task or a debt is "soon", the thirty a repair bill may
 * still name an immobilisation that ended, the 85 % that reads as a target
 * met — so changing one was a deployment. They are one row of the
 * database now (`fleet_settings`), edited from Settings, each change on the
 * trail with its reason.
 *
 * The row is the source at runtime. `DEFAULT_FLEET_SETTINGS` is what a new
 * database starts from — the values the literals held — and what a screen
 * shows when the row cannot be read.
 */

/** A time of day as minutes after the fleet's midnight: 19:15 is 1155. */
export type MinuteOfDay = number;

const MINUTES_PER_DAY = 24 * 60;

/** The three reminders the worker sends at an hour the manager chooses. */
export interface ReminderTimes {
  /** Evening: the day's takings not yet entered. */
  readonly missingRevenue: MinuteOfDay;
  /** Evening: debts past their due date. */
  readonly overdueDebts: MinuteOfDay;
  /** Morning: tasks due and papers running out. */
  readonly fleetAttention: MinuteOfDay;
}

/**
 * Everything the row holds, as the screens and the services read it.
 *
 * The reminder times are dated: a change made during a day applies from the
 * next one (`remindersFrom`), and the times it replaced (`earlier…`) stay in
 * force until then. The scheduler finds a job's slot for a day from the times
 * in force that day; moving today's slot after it ran, or to an hour already
 * past, would send the reminder twice or not at all.
 */
export interface FleetSettings {
  readonly missingRevenueRemindAt: MinuteOfDay;
  readonly overdueDebtsRemindAt: MinuteOfDay;
  readonly fleetAttentionRemindAt: MinuteOfDay;
  /** The first day the three times above apply; null when they always have. */
  readonly remindersFrom: BusinessDay | null;
  readonly earlierMissingRevenueRemindAt: MinuteOfDay | null;
  readonly earlierOverdueDebtsRemindAt: MinuteOfDay | null;
  readonly earlierFleetAttentionRemindAt: MinuteOfDay | null;

  /** Days ahead within which a paper reads as expiring. */
  readonly paperWarningDays: number;
  /** The papers every motorcycle in service must carry: one missing reads as unknown. */
  readonly expectedPaperKinds: readonly PaperKind[];
  /** The papers every driver still with the fleet must carry: one missing reads as unknown. */
  readonly expectedDriverPaperKinds: readonly DriverPaperKind[];
  /** Days ahead within which an open task reads as "soon". */
  readonly taskSoonDays: number;
  /** Days ahead within which a debt's due date is flagged. */
  readonly debtSoonDays: number;
  /** How far back the day's catch-up list looks for a day without takings. */
  readonly catchUpDays: number;
  /**
   * Days after its last one an immobilisation is still offered to a repair
   * bill: the garage's invoice often comes after the motorcycle is back.
   */
  readonly repairBillDays: number;

  /** At or above this share of its adjusted target (%), a motorcycle met it. */
  readonly targetMetRate: number;
  /** The record's completeness (%) from which it reads as complete… */
  readonly completenessGoodFrom: number;
  /** …as plain, with nothing to say… */
  readonly completenessFairFrom: number;
  /** …and as worth a look; below it, as alarming. */
  readonly completenessPoorFrom: number;
  /** Beyond this many weeks a payback projection is not quoted. */
  readonly paybackHorizonWeeks: number;
  /** Takings at or above this share of the target (%) ask for a second look. */
  readonly confirmTakingsFromRate: number;

  /** The language of a screen read by nobody signed in, and of a new account. */
  readonly defaultLocale: string;
  /** The name mail is sent under; the address is the deployment's. */
  readonly mailSenderName: string;
}

/**
 * What a new database starts from: the figures the code held as literals
 * until 2026-09-27. The migration that made the row writes these same values;
 * a test holds the two together.
 */
export const DEFAULT_FLEET_SETTINGS: FleetSettings = {
  missingRevenueRemindAt: 19 * 60,
  overdueDebtsRemindAt: 19 * 60 + 15,
  fleetAttentionRemindAt: 7 * 60 + 30,
  remindersFrom: null,
  earlierMissingRevenueRemindAt: null,
  earlierOverdueDebtsRemindAt: null,
  earlierFleetAttentionRemindAt: null,
  paperWarningDays: DEFAULT_PAPER_WARNING_DAYS,
  expectedPaperKinds: [PaperKind.INSURANCE],
  expectedDriverPaperKinds: ["LICENCE"],
  taskSoonDays: 7,
  debtSoonDays: 7,
  catchUpDays: 21,
  repairBillDays: 30,
  targetMetRate: 85,
  completenessGoodFrom: 100,
  completenessFairFrom: 95,
  completenessPoorFrom: 80,
  paybackHorizonWeeks: 156,
  confirmTakingsFromRate: 200,
  defaultLocale: "fr",
  mailSenderName: "MyTaxiManager",
};

/**
 * The bounds a manager may set, held by CHECKs of the same numbers in the
 * migration: a window of zero days that flags nothing, a reminder at 25:00, a
 * confirmation asked of every full day.
 */
export const FLEET_SETTING_BOUNDS = {
  paperWarningDays: { min: 0, max: 365 },
  taskSoonDays: { min: 1, max: 90 },
  debtSoonDays: { min: 1, max: 90 },
  catchUpDays: { min: 1, max: 90 },
  repairBillDays: { min: 0, max: 365 },
  targetMetRate: { min: 1, max: 100 },
  completeness: { min: 0, max: 100 },
  paybackHorizonWeeks: { min: 1, max: 1040 },
  confirmTakingsFromRate: { min: 101, max: 1000 },
  mailSenderName: { max: 100 },
} as const;

/** The reminder times in force on a day. */
export function reminderTimesOn(settings: FleetSettings, day: BusinessDay): ReminderTimes {
  const earlier =
    settings.remindersFrom !== null && day < settings.remindersFrom
      ? {
          missingRevenue: settings.earlierMissingRevenueRemindAt,
          overdueDebts: settings.earlierOverdueDebtsRemindAt,
          fleetAttention: settings.earlierFleetAttentionRemindAt,
        }
      : null;
  if (
    earlier &&
    earlier.missingRevenue !== null &&
    earlier.overdueDebts !== null &&
    earlier.fleetAttention !== null
  ) {
    return {
      missingRevenue: earlier.missingRevenue,
      overdueDebts: earlier.overdueDebts,
      fleetAttention: earlier.fleetAttention,
    };
  }
  return {
    missingRevenue: settings.missingRevenueRemindAt,
    overdueDebts: settings.overdueDebtsRemindAt,
    fleetAttention: settings.fleetAttentionRemindAt,
  };
}

type ReminderColumns = Pick<
  FleetSettings,
  | "missingRevenueRemindAt"
  | "overdueDebtsRemindAt"
  | "fleetAttentionRemindAt"
  | "remindersFrom"
  | "earlierMissingRevenueRemindAt"
  | "earlierOverdueDebtsRemindAt"
  | "earlierFleetAttentionRemindAt"
>;

function sameTimes(a: ReminderTimes, b: ReminderTimes): boolean {
  return (
    a.missingRevenue === b.missingRevenue &&
    a.overdueDebts === b.overdueDebts &&
    a.fleetAttention === b.fleetAttention
  );
}

/**
 * The reminder columns after a manager chose `wanted` on `today`.
 *
 * Today keeps the times in force this morning; `wanted` applies from
 * tomorrow. Choosing today's own times again withdraws a change not yet in
 * force, and choosing the times already chosen changes nothing.
 */
export function rescheduleReminders(
  settings: FleetSettings,
  wanted: ReminderTimes,
  today: BusinessDay,
): ReminderColumns {
  const chosen = {
    missingRevenue: settings.missingRevenueRemindAt,
    overdueDebts: settings.overdueDebtsRemindAt,
    fleetAttention: settings.fleetAttentionRemindAt,
  };
  if (sameTimes(wanted, chosen)) return reminderColumnsOf(settings);
  const current = {
    missingRevenueRemindAt: wanted.missingRevenue,
    overdueDebtsRemindAt: wanted.overdueDebts,
    fleetAttentionRemindAt: wanted.fleetAttention,
  };
  const inForce = reminderTimesOn(settings, today);
  if (sameTimes(wanted, inForce)) {
    return {
      ...current,
      remindersFrom: null,
      earlierMissingRevenueRemindAt: null,
      earlierOverdueDebtsRemindAt: null,
      earlierFleetAttentionRemindAt: null,
    };
  }
  return {
    ...current,
    remindersFrom: addDays(today, 1),
    earlierMissingRevenueRemindAt: inForce.missingRevenue,
    earlierOverdueDebtsRemindAt: inForce.overdueDebts,
    earlierFleetAttentionRemindAt: inForce.fleetAttention,
  };
}

function reminderColumnsOf(settings: FleetSettings): ReminderColumns {
  return {
    missingRevenueRemindAt: settings.missingRevenueRemindAt,
    overdueDebtsRemindAt: settings.overdueDebtsRemindAt,
    fleetAttentionRemindAt: settings.fleetAttentionRemindAt,
    remindersFrom: settings.remindersFrom,
    earlierMissingRevenueRemindAt: settings.earlierMissingRevenueRemindAt,
    earlierOverdueDebtsRemindAt: settings.earlierOverdueDebtsRemindAt,
    earlierFleetAttentionRemindAt: settings.earlierFleetAttentionRemindAt,
  };
}

/** A time of day as a form's time field writes it: `19:05`. */
export function timeOfDayText(minutes: MinuteOfDay): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** `19:05` read back as minutes after midnight, or null for anything else. */
export function readTimeOfDay(text: string): MinuteOfDay | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * What the report thresholds break together: the three completeness bands
 * must rise towards "complete", or a record could read as good and as
 * alarming at once.
 */
export function completenessBandBreaches(bands: {
  readonly completenessGoodFrom: number;
  readonly completenessFairFrom: number;
  readonly completenessPoorFrom: number;
}): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  if (bands.completenessFairFrom > bands.completenessGoodFrom) {
    breaches.push({
      field: "completenessFairFrom",
      messageKey: "validation.completenessBandsOrder",
      message: "The plain band must start at or below the complete one.",
    });
  }
  if (bands.completenessPoorFrom > bands.completenessFairFrom) {
    breaches.push({
      field: "completenessPoorFrom",
      messageKey: "validation.completenessBandsOrder",
      message: "The band worth a look must start at or below the plain one.",
    });
  }
  return breaches;
}

/**
 * What a whole settings row breaks, each on its field: the bounds the
 * database's CHECKs hold, the bands' order, a sender name that could break a
 * mail header. The forms refuse on these first; the writer refuses the row it
 * is about to store on the first, whatever form or revert it came from.
 */
export function fleetSettingsBreaches(settings: FleetSettings): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  const outOfRange = (field: string, value: number, bounds: { min: number; max: number }) => {
    if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
      breaches.push({
        field,
        messageKey: "validation.settingOutOfRange",
        message: `${field} must be a whole number from ${bounds.min} to ${bounds.max}`,
      });
    }
  };
  const minuteBounds = { min: 0, max: MINUTES_PER_DAY - 1 };
  outOfRange("missingRevenueRemindAt", settings.missingRevenueRemindAt, minuteBounds);
  outOfRange("overdueDebtsRemindAt", settings.overdueDebtsRemindAt, minuteBounds);
  outOfRange("fleetAttentionRemindAt", settings.fleetAttentionRemindAt, minuteBounds);
  outOfRange("paperWarningDays", settings.paperWarningDays, FLEET_SETTING_BOUNDS.paperWarningDays);
  outOfRange("taskSoonDays", settings.taskSoonDays, FLEET_SETTING_BOUNDS.taskSoonDays);
  outOfRange("debtSoonDays", settings.debtSoonDays, FLEET_SETTING_BOUNDS.debtSoonDays);
  outOfRange("catchUpDays", settings.catchUpDays, FLEET_SETTING_BOUNDS.catchUpDays);
  outOfRange("repairBillDays", settings.repairBillDays, FLEET_SETTING_BOUNDS.repairBillDays);
  outOfRange("targetMetRate", settings.targetMetRate, FLEET_SETTING_BOUNDS.targetMetRate);
  outOfRange(
    "completenessGoodFrom",
    settings.completenessGoodFrom,
    FLEET_SETTING_BOUNDS.completeness,
  );
  outOfRange(
    "completenessFairFrom",
    settings.completenessFairFrom,
    FLEET_SETTING_BOUNDS.completeness,
  );
  outOfRange(
    "completenessPoorFrom",
    settings.completenessPoorFrom,
    FLEET_SETTING_BOUNDS.completeness,
  );
  outOfRange(
    "paybackHorizonWeeks",
    settings.paybackHorizonWeeks,
    FLEET_SETTING_BOUNDS.paybackHorizonWeeks,
  );
  outOfRange(
    "confirmTakingsFromRate",
    settings.confirmTakingsFromRate,
    FLEET_SETTING_BOUNDS.confirmTakingsFromRate,
  );
  breaches.push(...completenessBandBreaches(settings));
  const name = settings.mailSenderName;
  if (
    name.trim() !== name ||
    name.length === 0 ||
    name.length > FLEET_SETTING_BOUNDS.mailSenderName.max ||
    /[<>"\p{Cc}]/u.test(name)
  ) {
    breaches.push({
      field: "mailSenderName",
      messageKey: "validation.senderNameCharacters",
      message: "A sender name is plain text without angle brackets, quotes or line breaks",
    });
  }
  if (settings.expectedPaperKinds.some((kind) => !PAPER_KINDS.includes(kind))) {
    breaches.push({
      field: "expectedPaperKinds",
      messageKey: "errors.INVALID_INPUT",
      message: "An expected paper is not a kind the fleet knows",
    });
  }
  if (settings.expectedDriverPaperKinds.some((kind) => !DRIVER_PAPER_KINDS.includes(kind))) {
    breaches.push({
      field: "expectedDriverPaperKinds",
      messageKey: "errors.INVALID_INPUT",
      message: "An expected driver paper is not a kind the fleet knows",
    });
  }
  return breaches;
}

/** The papers a manager may require, each once, in the order the screens offer them. */
export function expectedPaperKindsOf(kinds: readonly string[]): PaperKind[] {
  return PAPER_KINDS.filter((kind) => kinds.includes(kind));
}

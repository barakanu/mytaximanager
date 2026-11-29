import { currentFleetId, prisma, type FleetSettingsModel } from "@mtm/database";
import { requireCurrentFleetId } from "./require-fleet";
import {
  DEFAULT_FLEET_SETTINGS,
  type FleetSettings,
  type ReminderTimes,
  businessDayToDate,
  dateToBusinessDay,
  expectedDriverPaperKindsOf,
  expectedPaperKindsOf,
  fleetSettingsBreaches,
  rescheduleReminders,
  todayIn,
} from "@mtm/domain";
import { conflict, errorName, invalidInput } from "@mtm/domain/errors";
import { isSupportedLocale } from "@mtm/platform/i18n";
import { log } from "@mtm/platform/observability";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { type SnapshotRestore, restoredNumber, restoredText } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "./actor";
import { OPERATING_TERMS_CACHE_TTL_MS, operatingTerms } from "./terms";

/**
 * What a manager tunes, read from the `fleet_settings` row and written back
 * from Settings.
 *
 * One row, one writer: `updateFleetSettings` and a revert, each change on the
 * trail with its reason, behind the row's lock. The migration wrote the row;
 * the application never inserts or deletes one. A service that needs a window
 * or a threshold reads `fleetSettings()` once per request and hands the figure
 * to the domain function that takes it.
 *
 * Cached like the operating terms, with the same soft lifetime: this process
 * sees a save at once, another process — the worker, a second web server —
 * after at most `OPERATING_TERMS_CACHE_TTL_MS`.
 */

const cached = new Map<string, { readonly settings: FleetSettings; readonly at: number }>();
let generation = 0;
const loading = new Map<string, Promise<FleetSettings>>();
let clock = (): number => Date.now();

/** The stored settings, from the soft cache unless `fresh` asks for the row (`operatingTerms`). */
export async function fleetSettings(
  options: { readonly fresh?: boolean; readonly fleetId?: string } = {},
): Promise<FleetSettings> {
  const fleetId = options.fleetId ?? requireCurrentFleetId();
  const cache = cached.get(fleetId);
  if (!options.fresh && cache && clock() - cache.at < OPERATING_TERMS_CACHE_TTL_MS) {
    return cache.settings;
  }
  cached.delete(fleetId);
  const seen = generation;
  const pending = loading.get(fleetId) ?? readStored(fleetId);
  loading.set(fleetId, pending);
  try {
    const settings = await pending;
    if (generation === seen) {
      cached.set(fleetId, { settings, at: clock() });
    }
    return cached.get(fleetId)?.settings ?? settings;
  } finally {
    loading.delete(fleetId);
  }
}

/**
 * The settings for rendering only: the defaults a new fleet starts from on a
 * page nobody signed in to — which reads no fleet's row — and when the row
 * cannot be read, so the page still renders.
 */
export async function fleetSettingsForDisplay(): Promise<FleetSettings> {
  if (currentFleetId() === undefined) return DEFAULT_FLEET_SETTINGS;
  try {
    return await fleetSettings();
  } catch (error) {
    log("error", "settings.read.failed", { error: errorName(error) });
    return DEFAULT_FLEET_SETTINGS;
  }
}

/** For tests that rewrite the settings row between cases. */
export function resetFleetSettingsCache(): void {
  cached.clear();
  loading.clear();
  clock = () => Date.now();
}

/** Tests only: freeze or advance the cache clock without sleeping. */
export function setFleetSettingsClockForTests(next: () => number): void {
  clock = next;
}

async function readStored(fleetId: string): Promise<FleetSettings> {
  const row = await prisma.fleetSettings.findUnique({ where: { fleetId } });
  if (!row) {
    throw new Error(
      "The fleet's settings are not stored in this database. Their migration writes them " +
        "(`pnpm db:deploy`, `pnpm db:seed`, or the migrate image).",
    );
  }
  return settingsOf(row);
}

function settingsOf(row: FleetSettingsModel): FleetSettings {
  return {
    missingRevenueRemindAt: row.missingRevenueRemindAt,
    overdueDebtsRemindAt: row.overdueDebtsRemindAt,
    fleetAttentionRemindAt: row.fleetAttentionRemindAt,
    remindersFrom: row.remindersFrom ? dateToBusinessDay(row.remindersFrom) : null,
    earlierMissingRevenueRemindAt: row.earlierMissingRevenueRemindAt,
    earlierOverdueDebtsRemindAt: row.earlierOverdueDebtsRemindAt,
    earlierFleetAttentionRemindAt: row.earlierFleetAttentionRemindAt,
    paperWarningDays: row.paperWarningDays,
    expectedPaperKinds: expectedPaperKindsOf(row.expectedPaperKinds),
    expectedDriverPaperKinds: expectedDriverPaperKindsOf(row.expectedDriverPaperKinds),
    taskSoonDays: row.taskSoonDays,
    debtSoonDays: row.debtSoonDays,
    catchUpDays: row.catchUpDays,
    repairBillDays: row.repairBillDays,
    targetMetRate: row.targetMetRate,
    completenessGoodFrom: row.completenessGoodFrom,
    completenessFairFrom: row.completenessFairFrom,
    completenessPoorFrom: row.completenessPoorFrom,
    paybackHorizonWeeks: row.paybackHorizonWeeks,
    confirmTakingsFromRate: row.confirmTakingsFromRate,
    defaultLocale: row.defaultLocale,
    mailSenderName: row.mailSenderName,
  };
}

/** The figures a form may change: everything but how the reminder hours are dated. */
type EditableSettings = Omit<
  FleetSettings,
  | "remindersFrom"
  | "earlierMissingRevenueRemindAt"
  | "earlierOverdueDebtsRemindAt"
  | "earlierFleetAttentionRemindAt"
>;

/** One form's figures, and why they change. The others are left as they are. */
export type FleetSettingsChange = Partial<EditableSettings> & { readonly reason: string };

/**
 * Changes some of the settings. The reminder hours are dated: today keeps the
 * hours in force this morning, and the new ones apply from tomorrow, so the
 * worker never runs a day's reminder twice or skips it
 * (`rescheduleReminders`).
 */
export async function updateFleetSettings(
  change: FleetSettingsChange,
  actor: Actor,
  now: Date = new Date(),
): Promise<FleetSettings> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(change.reason);
  const { reason: _reason, ...figures } = change;
  return writeFleetSettings(
    figures,
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "UPDATE" },
    now,
  );
}

/**
 * Puts the settings back as a change on the trail found them, for
 * `revertChange`: the same write as Settings', recorded as a REVERT. The
 * reminder hours the snapshot held are chosen again, from tomorrow like any
 * other change of them.
 */
export async function restoreFleetSettings({
  snapshot,
  reason,
  actor,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const kinds = snapshot.expectedPaperKinds;
  const driverKinds = snapshot.expectedDriverPaperKinds;
  await writeFleetSettings(
    {
      missingRevenueRemindAt: restoredNumber(snapshot.missingRevenueRemindAt),
      overdueDebtsRemindAt: restoredNumber(snapshot.overdueDebtsRemindAt),
      fleetAttentionRemindAt: restoredNumber(snapshot.fleetAttentionRemindAt),
      paperWarningDays: restoredNumber(snapshot.paperWarningDays),
      expectedPaperKinds: expectedPaperKindsOf(
        Array.isArray(kinds) ? kinds.filter((kind) => typeof kind === "string") : [],
      ),
      ...(driverKinds === undefined
        ? {}
        : {
            expectedDriverPaperKinds: expectedDriverPaperKindsOf(
              Array.isArray(driverKinds)
                ? driverKinds.filter((kind) => typeof kind === "string")
                : [],
            ),
          }),
      taskSoonDays: restoredNumber(snapshot.taskSoonDays),
      debtSoonDays: restoredNumber(snapshot.debtSoonDays),
      catchUpDays: restoredNumber(snapshot.catchUpDays),
      // A snapshot taken before this figure was a setting says nothing of
      // it: it stays as it is now.
      ...(snapshot.repairBillDays === undefined
        ? {}
        : { repairBillDays: restoredNumber(snapshot.repairBillDays) }),
      targetMetRate: restoredNumber(snapshot.targetMetRate),
      completenessGoodFrom: restoredNumber(snapshot.completenessGoodFrom),
      completenessFairFrom: restoredNumber(snapshot.completenessFairFrom),
      completenessPoorFrom: restoredNumber(snapshot.completenessPoorFrom),
      paybackHorizonWeeks: restoredNumber(snapshot.paybackHorizonWeeks),
      confirmTakingsFromRate: restoredNumber(snapshot.confirmTakingsFromRate),
      defaultLocale: restoredText(snapshot.defaultLocale),
      mailSenderName: restoredText(snapshot.mailSenderName),
    },
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "REVERT" },
  );
}

/**
 * The application's one writer of the row: the next settings judged whole
 * before anything is written, each figure refused on its own field, the row
 * as it stood and as it was left on the trail.
 */
async function writeFleetSettings(
  figures: Partial<EditableSettings>,
  meta: {
    readonly actorId: string;
    readonly fleetId: string;
    readonly reason: string;
    readonly action: "UPDATE" | "REVERT";
  },
  now: Date = new Date(),
): Promise<FleetSettings> {
  // Read before the transaction: inside it, behind the row's lock, nothing
  // waits for a second connection.
  const today = todayIn(await operatingTerms({ fleetId: meta.fleetId }), now);
  let next: FleetSettings | undefined;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM fleet_settings WHERE "fleetId" = ${meta.fleetId}::uuid FOR NO KEY UPDATE`;
    const before = await tx.fleetSettings.findUnique({ where: { fleetId: meta.fleetId } });
    if (!before) throw conflict("correction.notReversible", "The fleet's settings are not stored");
    const current = settingsOf(before);
    const merged: FleetSettings = { ...current, ...figures };
    const wanted: ReminderTimes = {
      missingRevenue: merged.missingRevenueRemindAt,
      overdueDebts: merged.overdueDebtsRemindAt,
      fleetAttention: merged.fleetAttentionRemindAt,
    };
    const settled: FleetSettings = {
      ...merged,
      ...rescheduleReminders(current, wanted, today),
    };
    const [breach] = fleetSettingsBreaches(settled);
    if (breach) throw invalidInput(breach.messageKey, breach.message, { field: breach.field });
    if (!isSupportedLocale(settled.defaultLocale)) {
      throw invalidInput("errors.INVALID_INPUT", "The application does not ship this language", {
        field: "defaultLocale",
      });
    }
    const after = await tx.fleetSettings.update({
      where: { fleetId: meta.fleetId },
      data: {
        ...settled,
        remindersFrom: settled.remindersFrom ? businessDayToDate(settled.remindersFrom) : null,
        expectedPaperKinds: [...settled.expectedPaperKinds],
        expectedDriverPaperKinds: [...settled.expectedDriverPaperKinds],
      },
    });
    await recordAuditEvent(tx, {
      actorId: meta.actorId,
      action: meta.action,
      entityType: "FleetSettings",
      entityId: meta.fleetId,
      reason: meta.reason,
      lineageId: meta.fleetId,
      before: snapshotFor("FleetSettings", before),
      after: snapshotFor("FleetSettings", after),
    });
    next = settingsOf(after);
  });
  generation += 1;
  cached.set(meta.fleetId, { settings: next!, at: clock() });
  return next!;
}

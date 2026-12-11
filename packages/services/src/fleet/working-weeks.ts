import { type Prisma, type WorkingWeekModel, isUniqueViolation, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type DayKind,
  type WeekKinds,
  businessDayToDate,
  dateToBusinessDay,
  dayOfWeek,
  weekKindsOf,
} from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import type { WorkingWeekInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import { type SnapshotRestore, restoredText } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";

/**
 * The fleet's week, from a day: which weekdays the driver owes the takings
 * (`DUE`), which are the driver's (`DRIVER`), which the motorcycles rest
 * (`REST`).
 *
 * The week in force on a day is the latest starting on or before it, and the
 * first one for a day before them all. A change says from when, so the weeks
 * already closed keep the week they were worked to; a week may start ahead,
 * as a plan. A week from a day that already starts one corrects it in place.
 * Every change says why, and none is deleted. A new database has its first
 * week from `OPERATION` (provisioning); the screens own it after that.
 */

export interface WorkingWeekRecord {
  readonly id: string;
  readonly startsOn: BusinessDay;
  /** One kind per weekday, Sunday first: the index is `dayOfWeek`. */
  readonly kinds: WeekKinds;
}

/** The seven columns, as the table names them. */
const COLUMNS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

function toWeekView(row: WorkingWeekModel): WorkingWeekRecord {
  return {
    id: row.id,
    startsOn: dateToBusinessDay(row.startsOn),
    // Text under a CHECK allowing exactly the domain's kinds.
    kinds: weekKindsOf(row as WorkingWeekModel & Record<(typeof COLUMNS)[number], DayKind>),
  };
}

/** Every week the fleet has had, the latest first. */
export async function workingWeeks(): Promise<WorkingWeekRecord[]> {
  const rows = await prisma.workingWeek.findMany({ orderBy: { startsOn: "desc" } });
  return rows.map(toWeekView);
}

/** The week in force on a day: the latest begun by then, or the first before them all. */
export async function weekInForce(
  day: BusinessDay,
  client: Prisma.TransactionClient = prisma,
): Promise<WorkingWeekRecord> {
  const date = businessDayToDate(day);
  const row =
    (await client.workingWeek.findFirst({
      where: { startsOn: { lte: date } },
      orderBy: { startsOn: "desc" },
    })) ?? (await client.workingWeek.findFirst({ orderBy: { startsOn: "asc" } }));
  if (!row) {
    throw new Error(
      "No working week is stored. The migrate step writes the first one (`pnpm db:deploy`).",
    );
  }
  return toWeekView(row);
}

/** What a day is in the week in force: whose it is, before any motorcycle is asked. */
export async function kindOfDay(day: BusinessDay): Promise<DayKind> {
  return (await weekInForce(day)).kinds[dayOfWeek(day)];
}

/** Sets the fleet's week from a day, and says why. */
export async function setWorkingWeek(
  input: WorkingWeekInput,
  actor: Actor,
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  const kinds = {
    monday: input.monday,
    tuesday: input.tuesday,
    wednesday: input.wednesday,
    thursday: input.thursday,
    friday: input.friday,
    saturday: input.saturday,
    sunday: input.sunday,
  };
  const startsOn = businessDayToDate(input.startsOn);
  try {
    return await prisma.$transaction(async (tx) => {
      const fleetId = actor.fleetId;
      const same = await tx.workingWeek.findUnique({
        where: { fleetId_startsOn: { fleetId, startsOn } },
        select: { id: true },
      });
      if (same) {
        await updateMasterData(tx, WEEK, same.id, { actorId: actor.id, reason }, (before) =>
          COLUMNS.every((column) => before[column] === kinds[column])
            ? Promise.resolve(null)
            : tx.workingWeek.update({ where: { id: same.id }, data: kinds }),
        );
        return { id: same.id };
      }
      const created = await createMasterData(
        tx,
        WEEK,
        actor.id,
        () => tx.workingWeek.create({ data: { fleetId, startsOn, ...kinds } }),
        reason,
      );
      return { id: created.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "startsOn")) {
      throw conflict("errors.CONFLICT", "A week from that day was written at the same moment");
    }
    throw error;
  }
}

/**
 * Puts a week back as a change on the trail found it, for `revertChange`: its
 * seven kinds, from the same day. Recorded as a REVERT.
 */
export async function restoreWorkingWeek({
  id,
  snapshot,
  reason,
  actor,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const kinds = Object.fromEntries(
    COLUMNS.map((column) => [column, restoredKind(snapshot[column])]),
  ) as Record<(typeof COLUMNS)[number], DayKind>;
  await prisma.$transaction((tx) =>
    updateMasterData(tx, WEEK, id, { actorId: actor.id, reason, action: "REVERT" }, () =>
      tx.workingWeek.update({ where: { id }, data: kinds }),
    ),
  );
}

function restoredKind(value: Prisma.JsonValue | undefined): DayKind {
  const kind = restoredText(value);
  if (kind === "DUE" || kind === "DRIVER" || kind === "REST") return kind;
  throw invalidInput("errors.INVALID_INPUT", "A restored weekday kind is not one the week knows");
}

const WEEK: MasterData<WorkingWeekModel> = {
  table: "working_weeks",
  entityType: "WorkingWeek",
  missing: "workingWeek.one",
  find: (tx, id) => tx.workingWeek.findUnique({ where: { id } }),
};

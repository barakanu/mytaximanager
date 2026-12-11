import { type BusinessDay, businessDayToDate, dateToBusinessDay, licenceOnFile } from "@mtm/domain";
import type { DriverStatus } from "@mtm/domain";
import { type DriverModel, type Prisma, prisma } from "@mtm/database";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { DriverInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredOptionalDay,
  restoredText,
} from "../audit/snapshot-values";
import { ATTACHMENT_SUMMARY, type AttachmentSummary } from "../evidence/records";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { type Page, cursorPage } from "../shared/page";
import { assertNotInTheFuture } from "../shared/terms";
import { writeOffAdvances } from "../documents/advances";
import { recordUndatedLicence } from "./driver-papers";
import { closeAssignments, openAssignment, rethrowOverlap } from "./assignments";
import { liveOn } from "./calendar";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { closeTasksOf } from "./tasks";
import {
  type SuspensionRecord,
  closeSuspensions,
  suspensionsOf,
  suspensionsOn,
} from "./suspensions";

/**
 * The people who ride: their records and their leaving. The erasure of what
 * identifies them once they have left is `driver-erasure.ts`.
 */

export interface DriverSummary {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly hasLicence: boolean;
  readonly status: DriverStatus;
  readonly joinedOn: BusinessDay;
  readonly leftOn: BusinessDay | null;
  readonly notes: string | null;
  readonly anonymizedAt: Date | null;
  /** A licence, an identity document. Withdrawn with the personal data. */
  readonly attachments: readonly AttachmentSummary[];
  readonly currentAssignment: {
    readonly id: string;
    readonly motorcycleId: string;
    readonly motorcycleNumber: number;
    readonly since: BusinessDay;
  } | null;
  /** How many motorcycles the driver has been given, in all. */
  readonly assignmentCount: number;
  /**
   * The suspension they are under on the day asked about, or null:
   * "suspended" is derived from this, never stored.
   */
  readonly suspension: SuspensionRecord | null;
}

/** A driver with every motorcycle they ever rode: their own page. */
export interface DriverRecord extends DriverSummary {
  /** Who rode what, and when, most recent first. */
  readonly assignments: readonly {
    readonly id: string;
    readonly motorcycleId: string;
    readonly motorcycleNumber: number;
    readonly startsOn: BusinessDay;
    readonly endsOn: BusinessDay | null;
  }[];
  /** Every suspension, voided ones included, the latest first. */
  readonly suspensions: readonly SuspensionRecord[];
}

const ASSIGNMENT_SELECT = {
  id: true,
  driverId: true,
  motorcycleId: true,
  startsOn: true,
  endsOn: true,
  motorcycle: { select: { number: true } },
} as const;

type AssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

const DRIVER_INCLUDE = {
  attachments: ATTACHMENT_SUMMARY,
  papers: { select: { kind: true } },
  _count: { select: { assignments: true } },
} as const;

type DriverRow = Prisma.DriverGetPayload<{ include: typeof DRIVER_INCLUDE }>;

function toDriverView(
  row: DriverRow,
  current: AssignmentRow | undefined,
  suspension: SuspensionRecord | undefined,
): DriverSummary {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    hasLicence: licenceOnFile(row.papers),
    status: row.status,
    joinedOn: dateToBusinessDay(row.joinedOn),
    leftOn: row.leftOn ? dateToBusinessDay(row.leftOn) : null,
    notes: row.notes,
    anonymizedAt: row.anonymizedAt,
    attachments: row.attachments,
    assignmentCount: row._count.assignments,
    suspension: suspension ?? null,
    currentAssignment: current
      ? {
          id: current.id,
          motorcycleId: current.motorcycleId,
          motorcycleNumber: current.motorcycle.number,
          since: dateToBusinessDay(current.startsOn),
        }
      : null,
  };
}

/**
 * The most recent open assignment of each driver, keyed by driver.
 *
 * Read on its own rather than taken from the driver's latest rides: a long
 * history could push it off a bounded list, and whichever open row came back
 * first showed a stale motorcycle after a handover that left the previous
 * assignment open.
 */
async function currentAssignments(driverId?: string): Promise<Map<string, AssignmentRow>> {
  const open = await prisma.assignment.findMany({
    where: { endsOn: null, ...(driverId ? { driverId } : {}) },
    select: ASSIGNMENT_SELECT,
    orderBy: [{ startsOn: "desc" }, { id: "desc" }],
  });
  const byDriver = new Map<string, AssignmentRow>();
  for (const assignment of open) {
    if (!byDriver.has(assignment.driverId)) byDriver.set(assignment.driverId, assignment);
  }
  return byDriver;
}

/**
 * The roster, each driver with their current motorcycle and how many they
 * have ridden.
 *
 * Not their rides: the roster shows none, and a list of every driver's rides
 * cut to the latest few is read whole and cut afterwards — Prisma batches a
 * relation into one query over every parent and applies a nested `take` to
 * the rows it brought back — so a history that grows with every handover
 * would be read on each visit. The current assignment is read on its own,
 * and so are the suspensions running on `day`. A page of it, by status, then
 * name, then id: an order no two drivers share.
 */
export async function listDrivers(page: Page, day: BusinessDay): Promise<DriverSummary[]> {
  const [rows, current, suspended] = await Promise.all([
    prisma.driver.findMany({
      orderBy: [{ status: "asc" }, { name: "asc" }, { id: "asc" }],
      include: DRIVER_INCLUDE,
      ...cursorPage(page),
    }),
    currentAssignments(),
    suspensionsOn(day),
  ]);
  return rows.map((row) => toDriverView(row, current.get(row.id), suspended.get(row.id)));
}

/**
 * A driver by id, for their own page, with every motorcycle they ever rode and
 * every suspension, as they stand on `day`.
 *
 * One driver, read once, on the page whose job is to show the whole history.
 */
export async function getDriver(id: string, day: BusinessDay): Promise<DriverRecord> {
  const [row, current, suspensions] = await Promise.all([
    prisma.driver.findUnique({
      where: { id },
      include: {
        ...DRIVER_INCLUDE,
        assignments: {
          select: ASSIGNMENT_SELECT,
          orderBy: [{ startsOn: "desc" }, { id: "desc" }],
        },
      },
    }),
    currentAssignments(id),
    suspensionsOf(id),
  ]);
  if (!row) throw notFound("driver.one");
  return {
    ...toDriverView(row, current.get(row.id), liveOn(suspensions, day)),
    suspensions,
    assignments: row.assignments.map((item) => ({
      id: item.id,
      motorcycleId: item.motorcycleId,
      motorcycleNumber: item.motorcycle.number,
      startsOn: dateToBusinessDay(item.startsOn),
      endsOn: item.endsOn ? dateToBusinessDay(item.endsOn) : null,
    })),
  };
}

export interface DriverChoice {
  readonly id: string;
  readonly name: string;
}

export async function selectableDrivers(): Promise<DriverChoice[]> {
  return prisma.driver.findMany({
    where: { status: { not: "LEFT" }, anonymizedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/**
 * A validated driver form: with the id of the driver it corrects, or, for a new
 * one, the motorcycle they take.
 */
export type UpsertDriverInput = DriverInput & {
  readonly id?: string;
  /**
   * The motorcycle a driver being added rides from the day they join, written
   * with the driver in the same transaction. A correction never carries one:
   * a driver already on the roster changes motorcycle through `replaceDriver`.
   */
  readonly motorcycleId?: string | null;
  /**
   * Record a licence without a term, on a driver being added: the papers page
   * is where the expiry is typed.
   */
  readonly hasLicence?: boolean;
  /** Why the driver is being corrected. Required when `id` is set. */
  readonly reason?: string;
  /**
   * What follows from a correction that marks the driver as gone, as its form
   * listed it and the manager chose: the open tasks about them to close, and
   * the open advances to write off. Ignored otherwise.
   */
  readonly closeTaskIds?: readonly string[];
  readonly writeOffDebtIds?: readonly string[];
};

/**
 * Adds a driver, or corrects one.
 *
 * A leaving date belongs to a driver who has left and to nobody else. Leaving
 * ends whatever motorcycle they were still assigned to on that day, so the
 * motorcycle can be handed to someone else without an overlap refusal, and
 * any suspension still running. Neither the day they joined nor the day they
 * left may be ahead of the fleet's calendar: the roster records who rides, not
 * who is expected to. The refusal names the field the day came from.
 *
 * A new driver may take a motorcycle from the day they join. If somebody else
 * rides it over those days the database refuses the overlap, and the driver is
 * not recorded either.
 *
 * A correction that marks them as gone also does, in the same transaction and
 * with the reason given for it, what the form proposed and the manager kept:
 * it closes the open tasks about them (`closeTasksOf`) and writes off the
 * advances chosen for it (`writeOffAdvances`). The advances left open stay
 * owed, on the driver's page and in the debts, under a driver named as gone.
 *
 * Answers with the driver's id, so the form that adds one can open their page.
 */
export async function upsertDriver(
  input: UpsertDriverInput,
  actor: Actor,
  today: BusinessDay,
  now: Date = new Date(),
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  const leftOn = input.status === "LEFT" ? (input.leftOn ?? null) : null;
  if (input.status === "LEFT" && !leftOn) {
    throw invalidInput("common.requiredField", "A driver who left needs a leaving date");
  }
  if (input.id && input.motorcycleId) {
    throw invalidInput(
      "errors.INVALID_INPUT",
      "A motorcycle is set on a driver being added, never on a correction",
    );
  }
  // No floor at the books' first day: a driver who joined before the fleet
  // opened its books joined then.
  assertNotInTheFuture(input.joinedOn, today, "joinedOn");
  if (leftOn) assertNotInTheFuture(leftOn, today, "leftOn");
  const id = input.id;
  const reason = id ? requireChangeReason(input.reason) : null;

  const data = {
    name: input.name,
    phone: input.phone ?? null,
    status: input.status,
    joinedOn: businessDayToDate(input.joinedOn),
    leftOn: leftOn ? businessDayToDate(leftOn) : null,
    notes: input.notes ?? null,
  };

  try {
    return await prisma.$transaction(async (tx) => {
      if (id && reason) {
        await updateMasterData(tx, DRIVER, id, { actorId: actor.id, reason }, (before) => {
          assertDriverMayBeRewritten(before);
          return tx.driver.update({ where: { id }, data });
        });
        if (leftOn) {
          await closeAssignments(tx, { driverId: id }, leftOn, actor.id, reason);
          const change = { actorId: actor.id, reason, now };
          await closeTasksOf(tx, { driverId: id }, input.closeTaskIds ?? [], change);
          await writeOffAdvances(tx, input.writeOffDebtIds ?? [], { actor, reason, now }, id);
          await closeSuspensions(tx, id, leftOn, actor.id, reason);
        }
        return { id };
      }
      const created = await createMasterData(tx, DRIVER, actor.id, () =>
        tx.driver.create({ data }),
      );
      if (input.hasLicence) {
        await recordUndatedLicence(tx, created.id, actor.id);
      }
      if (input.motorcycleId) {
        await openAssignment(
          tx,
          { motorcycleId: input.motorcycleId, driverId: created.id, startsOn: input.joinedOn },
          actor.id,
        );
      }
      return { id: created.id };
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/**
 * Puts a driver's status and dates back as a change on their trail found
 * them, for `revertChange`. Never their name, phone or notes: the trail keeps
 * only whether they were there, so identifiers are not written back from it.
 * The same checks as a form's correction, behind the same lock — an anonymised
 * driver stays frozen — and the same consequence: a driver put back as gone
 * stops riding on the day they left. Recorded as a REVERT.
 */
export async function restoreDriver({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const status = restoredText(snapshot.status) as DriverStatus;
  const joinedOn = restoredDay(snapshot.joinedOn);
  const leftOn = status === "LEFT" ? restoredOptionalDay(snapshot.leftOn) : null;
  if (status === "LEFT" && !leftOn) {
    throw invalidInput("common.requiredField", "A driver who left needs a leaving date");
  }
  assertNotInTheFuture(joinedOn, today, "joinedOn");
  if (leftOn) assertNotInTheFuture(leftOn, today, "leftOn");
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  await prisma.$transaction(async (tx) => {
    await updateMasterData(tx, DRIVER, id, change, (was) => {
      assertDriverMayBeRewritten(was);
      return tx.driver.update({
        where: { id },
        data: {
          status,
          joinedOn: businessDayToDate(joinedOn),
          leftOn: leftOn ? businessDayToDate(leftOn) : null,
        },
      });
    });
    if (leftOn) {
      await closeAssignments(tx, { driverId: id }, leftOn, actor.id, reason);
      await closeSuspensions(tx, id, leftOn, actor.id, reason);
    }
  });
}

/**
 * An anonymised driver is frozen: a form edit and a restore both refuse to
 * rewrite the row. Identifiers are already gone; restoring dates or status
 * alone would leave a ghost that looks live.
 */
function assertDriverMayBeRewritten(driver: { readonly anonymizedAt: Date | null }): void {
  if (driver.anonymizedAt) {
    throw conflict("driver.anonymizedLocked", "An anonymised driver record cannot be rewritten");
  }
}

export const DRIVER: MasterData<DriverModel> = {
  table: "drivers",
  entityType: "Driver",
  missing: "driver.one",
  find: (tx, id) => tx.driver.findUnique({ where: { id } }),
};

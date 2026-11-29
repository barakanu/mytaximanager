import { type LogEntryModel, type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type LogEntryKind,
  businessDayToDate,
  dateToBusinessDay,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import type { LogEntryInput, UpdateLogEntryInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import { ATTACHMENT_SUMMARY, type AttachmentSummary } from "../evidence/records";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { type Page, cursorPage } from "../shared/page";
import { assertNotBeforeActivityStart } from "../shared/activity-start";
import { activityStart, assertNotInTheFuture } from "../shared/terms";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { assertRecordsExist } from "./references";

/**
 * The logbook: dated notes about what happened.
 *
 * The figures say how much a day earned and a repair cost; a note says what
 * happened — the accident, the police, the arrangement with the family, the
 * three weeks off the road. Each is attached to a motorcycle, a driver, both,
 * or the fleet, and carries the photographs that go with it.
 *
 * A note is never deleted. The application role holds no DELETE on the table;
 * a wrong note is corrected by the manager with a reason, and the audit trail
 * keeps every earlier wording under the note's own id as its lineage — the
 * same trail the fleet's records use, read by the same panel.
 */

export interface LogEntryView {
  readonly id: string;
  readonly day: BusinessDay;
  readonly kind: LogEntryKind;
  readonly text: string;
  readonly motorcycle: { readonly id: string; readonly number: number } | null;
  /** The name is the row's: empty once the driver has been anonymised. */
  readonly driver: { readonly id: string; readonly name: string } | null;
  readonly createdBy: { readonly id: string; readonly name: string } | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly attachments: readonly AttachmentSummary[];
}

const LOG_ENTRY_SELECTION = {
  id: true,
  day: true,
  kind: true,
  text: true,
  motorcycle: { select: { id: true, number: true } },
  driver: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
  updatedAt: true,
  attachments: ATTACHMENT_SUMMARY,
} satisfies Prisma.LogEntrySelect;

type LogEntryRow = Prisma.LogEntryGetPayload<{ select: typeof LOG_ENTRY_SELECTION }>;

function toLogEntryView(row: LogEntryRow): LogEntryView {
  return {
    id: row.id,
    day: dateToBusinessDay(row.day),
    kind: row.kind as LogEntryKind,
    text: row.text,
    motorcycle: row.motorcycle,
    driver: row.driver,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    attachments: row.attachments,
  };
}

/** Which notes, and which page of them (`Page`: the limit, a cursor or `through`). */
export interface LogEntryFilter extends Page {
  readonly motorcycleId?: string;
  readonly driverId?: string;
  readonly day?: BusinessDay;
  readonly kind?: LogEntryKind;
  /** Words of the note, matched on the server so a paged list cannot miss older rows. */
  readonly q?: string;
}

function filterWhere(filter: LogEntryFilter): Prisma.LogEntryWhereInput {
  const term = filter.q?.trim();
  return {
    ...(filter.motorcycleId ? { motorcycleId: filter.motorcycleId } : {}),
    ...(filter.driverId ? { driverId: filter.driverId } : {}),
    ...(filter.day ? { day: businessDayToDate(filter.day) } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(term ? { text: { contains: term, mode: "insensitive" } } : {}),
  };
}

/** Newest first: the latest day, then the note written last, then the identifier. */
const NEWEST_FIRST = [
  { day: "desc" },
  { createdAt: "desc" },
  { id: "desc" },
] as const satisfies Prisma.LogEntryOrderByWithRelationInput[];

/**
 * The notes, newest day first; within a day, the one written last first.
 *
 * Paged like every screen's list (`shared/page.ts`): a page after a note
 * starts where that note stands in the order, and `through` reads back from
 * a note towards the newest — the `limit` notes nearest to it, the newest
 * left off when there are more. Notes written in one instant share their day
 * and `createdAt`; the identifier orders them, so a page boundary between two
 * of them neither repeats nor skips one. A note that is not there — a
 * hand-edited link — anchors nothing, and the answer is empty.
 */
export async function listLogEntries(filter: LogEntryFilter): Promise<LogEntryView[]> {
  const anchor = filter.through ?? filter.cursor;
  if (
    anchor &&
    !(await prisma.logEntry.findUnique({ where: { id: anchor }, select: { id: true } }))
  ) {
    return [];
  }
  const rows = await prisma.logEntry.findMany({
    where: filterWhere(filter),
    select: LOG_ENTRY_SELECTION,
    orderBy: [...NEWEST_FIRST],
    ...cursorPage(filter),
  });
  return rows.map(toLogEntryView);
}

export async function getLogEntry(id: string): Promise<LogEntryView> {
  const row = await prisma.logEntry.findUnique({ where: { id }, select: LOG_ENTRY_SELECTION });
  if (!row) throw notFound("logbook.one");
  return toLogEntryView(row);
}

/**
 * Writes a note down.
 *
 * Dated a day that has happened: a note is an account of something, never a
 * plan. The refusal names the field, so the form places it under the date.
 */
export async function createLogEntry(
  input: LogEntryInput,
  actor: Actor,
  today: BusinessDay,
): Promise<LogEntryView> {
  await assertFleetManager(actor);
  assertNotInTheFuture(input.day, today, "day");
  assertNotBeforeActivityStart(input.day, await activityStart(), "day");
  const created = await prisma.$transaction(async (tx) => {
    await assertRecordsExist(tx, input);
    return createMasterData(tx, LOG_ENTRY, actor.id, () =>
      tx.logEntry.create({
        data: {
          day: businessDayToDate(input.day),
          kind: input.kind,
          text: input.text,
          motorcycleId: input.motorcycleId ?? null,
          driverId: input.driverId ?? null,
          createdById: actor.id,
        },
      }),
    );
  });
  return getLogEntry(created.id);
}

/**
 * Corrects a note, with a reason.
 *
 * The earlier wording is not lost: the audit event carries it, under the
 * note's id as its lineage, and a revert writes it back as a new change.
 */
export async function updateLogEntry(
  input: UpdateLogEntryInput,
  actor: Actor,
  today: BusinessDay,
): Promise<LogEntryView> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  assertNotInTheFuture(input.day, today, "day");
  assertNotBeforeActivityStart(input.day, await activityStart(), "day");
  await prisma.$transaction((tx) =>
    updateMasterData(tx, LOG_ENTRY, input.id, { actorId: actor.id, reason }, async () => {
      await assertRecordsExist(tx, input);
      return tx.logEntry.update({
        where: { id: input.id },
        data: {
          day: businessDayToDate(input.day),
          kind: input.kind,
          text: input.text,
          motorcycleId: input.motorcycleId ?? null,
          driverId: input.driverId ?? null,
        },
      });
    }),
  );
  return getLogEntry(input.id);
}

/**
 * Puts a note back as a change on its trail found it — its wording, its day,
 * its kind and what it is about — for `revertChange`. A subject that has since
 * left the fleet is still a row, so the note can name it again. Recorded as a
 * REVERT.
 */
export async function restoreLogEntry({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const day = restoredDay(snapshot.day);
  assertNotInTheFuture(day, today, "day");
  assertNotBeforeActivityStart(day, await activityStart(), "day");
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  await prisma.$transaction((tx) =>
    updateMasterData(tx, LOG_ENTRY, id, change, () =>
      tx.logEntry.update({
        where: { id },
        data: {
          day: businessDayToDate(day),
          kind: restoredText(snapshot.kind),
          text: restoredText(snapshot.text),
          motorcycleId: restoredOptionalText(snapshot.motorcycleId),
          driverId: restoredOptionalText(snapshot.driverId),
        },
      }),
    ),
  );
}

const LOG_ENTRY: MasterData<LogEntryModel> = {
  table: "log_entries",
  entityType: "LogEntry",
  missing: "logbook.one",
  find: (tx, id) => tx.logEntry.findUnique({ where: { id } }),
};

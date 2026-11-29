import { Prisma, prisma } from "@mtm/database";
import { type BusinessDay, addDays, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { recordAuditEvent, snapshotFor } from "../audit/events";
import { type Actor, assertFleetManager } from "../shared/actor";
import { assertNotBeforeActivityStart } from "../shared/activity-start";
import { calendarBounds } from "../shared/terms";

/**
 * Closing the books through a day.
 *
 * A correction posts on the day it is made, so it never moves a balance
 * already reported. A backdated entry did: takings for 31 August recorded on
 * 2 September changed every balance from 31 August on. Once the manager closes
 * the books through a day, a movement about a closed day is posted on the first
 * open day instead, keeping the day it is about in `occurredOn`. The record
 * itself keeps its own date, so activity reports still place it where it
 * happened.
 *
 * The database refuses a line posted on a closed day whoever writes it; this
 * module is how the services avoid ever asking it to.
 */

/**
 * Serialises posting against closing.
 *
 * Every writer takes it shared, reads the closing and posts, inside one
 * transaction; closing takes it exclusively. A closing therefore never lands
 * between a writer's read and its insert, which would otherwise surface as the
 * database's refusal instead of a line posted on the right day.
 */
// `BigInt(…)` rather than a `…n` literal, and the same in `scheduler.ts`: the
// key is a 64-bit integer that no `number` can hold, and static analysis has no
// type for a BigInt literal — it read every use of the constant below as
// `undefined`. The value is the one the queries have always bound.
const CLOSING_LOCK_KEY = BigInt("0x6d746d636c6f73"); // "mtm clos"

export interface Posting {
  /** The day the line is posted on. */
  readonly date: Date;
  /** The day it is about, when that day was closed; null otherwise. */
  readonly occurredOn: Date | null;
}

/** The latest day the books are closed through, or null. */
async function closedThrough(client: Prisma.TransactionClient): Promise<BusinessDay | null> {
  const [row] = await client.$queryRaw<{ closedThrough: Date | null }[]>(Prisma.sql`
    SELECT max("closedThrough") AS "closedThrough" FROM period_closings
  `);
  return row?.closedThrough ? dateToBusinessDay(row.closedThrough) : null;
}

/** Where a movement about `day` is posted, given a closing. Pure. */
export function postingDayFor(
  day: BusinessDay,
  closed: BusinessDay | null,
): { readonly postedOn: BusinessDay; readonly occurredOn: BusinessDay | null } {
  if (closed === null || day > closed) return { postedOn: day, occurredOn: null };
  return { postedOn: addDays(closed, 1), occurredOn: day };
}

/**
 * Where a movement about `day` is posted. Call inside the transaction that
 * writes the line.
 */
export async function postingFor(tx: Prisma.TransactionClient, day: BusinessDay): Promise<Posting> {
  await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock_shared(${CLOSING_LOCK_KEY})`);
  const { postedOn, occurredOn } = postingDayFor(day, await closedThrough(tx));
  return {
    date: businessDayToDate(postedOn),
    occurredOn: occurredOn ? businessDayToDate(occurredOn) : null,
  };
}

export interface PeriodClosingRecord {
  readonly closedThrough: BusinessDay;
  readonly closedAt: Date;
  readonly closedBy: { readonly id: string; readonly name: string } | null;
  readonly note: string | null;
}

/** The current closing, or null while nothing has been closed. */
export async function currentClosing(): Promise<PeriodClosingRecord | null> {
  const row = await prisma.periodClosing.findFirst({
    orderBy: { closedThrough: "desc" },
    select: {
      closedThrough: true,
      closedAt: true,
      note: true,
      closedBy: { select: { id: true, name: true } },
    },
  });
  return row ? { ...row, closedThrough: dateToBusinessDay(row.closedThrough) } : null;
}

/** The days a new closing may run through, both included. */
export interface ClosingWindow {
  readonly earliest: BusinessDay;
  readonly latest: BusinessDay;
}

/**
 * The days a closing may be taken through on `today`, or null when there is
 * none: after the last closing — the first one from the activity's first day
 * (`start`) — and no later than yesterday: the rules `closePeriod` refuses
 * on, read ahead of time so the form offers only what it will accept.
 */
export function closingWindow(
  closing: Pick<PeriodClosingRecord, "closedThrough"> | null,
  today: BusinessDay,
  start: BusinessDay,
): ClosingWindow | null {
  const earliest = closing ? addDays(closing.closedThrough, 1) : start;
  const latest = addDays(today, -1);
  return earliest <= latest ? { earliest, latest } : null;
}

/**
 * Closes the books through `through`.
 *
 * Only forward, and only through a day that is over in the fleet's calendar.
 * Nothing is rewritten: lines already posted stay where they are, and what
 * arrives later about a closed day posts on the first open one.
 */
export async function closePeriod(
  through: BusinessDay,
  actor: Actor,
  note?: string | null,
): Promise<PeriodClosingRecord> {
  await assertFleetManager(actor);
  const { today, start } = await calendarBounds();
  if (through >= today) {
    throw invalidInput("closing.notOver", `Cannot close through ${through}: the day is not over`, {
      day: through,
    });
  }
  // Nothing was kept before the activity's first day: a closing through a day
  // before it would freeze books that never were.
  assertNotBeforeActivityStart(through, start, "through");

  // The note arrives trimmed by its schema; a blank one is no note.
  const kept = note || null;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(${CLOSING_LOCK_KEY})`);
    const closed = await closedThrough(tx);
    if (closed !== null && through <= closed) {
      throw conflict("closing.alreadyClosed", `The books are already closed through ${closed}`, {
        day: closed,
      });
    }
    const created = await tx.periodClosing.create({
      data: { closedThrough: businessDayToDate(through), note: kept, closedById: actor.id },
      select: {
        id: true,
        closedAt: true,
        note: true,
        closedBy: { select: { id: true, name: true } },
      },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "PERIOD_CLOSED",
      entityType: "PeriodClosing",
      entityId: created.id,
      before: snapshotFor("PeriodClosing", { closedThrough: closed }),
      after: snapshotFor("PeriodClosing", { closedThrough: through, note: kept }),
    });
    return {
      closedThrough: through,
      closedAt: created.closedAt,
      closedBy: created.closedBy,
      note: created.note,
    };
  });
}

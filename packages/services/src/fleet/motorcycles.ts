import {
  type BusinessDay,
  type Holding,
  type ServiceWindow,
  businessDayToDate,
  dateToBusinessDay,
  isInService,
  isOwnedOn,
} from "@mtm/domain";
import type { MotorcycleStatus } from "@mtm/domain";
import { type MotorcycleModel, type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { MotorcycleInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredNumber,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import { ATTACHMENT_SUMMARY, type AttachmentSummary } from "../evidence/records";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { type Page, cursorPage } from "../shared/page";
import { closeAssignments, openAssignment } from "./assignments";
import { activityStartIn } from "../shared/activity-start";
import { assertNotInTheFuture } from "../shared/terms";
import { liveOn } from "./calendar";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { closeTasksOf } from "./tasks";
import {
  type TermsRecord,
  termsHistory,
  termsInForce,
  writeMotorcycleTerms,
} from "./motorcycle-terms";
import { type StandDownRecord, standDownsOf, standDownsOn } from "./stand-down-records";
import { closeStandDowns } from "./stand-downs";
import { assertActivePartner } from "../documents/partners";
import { type SaleRecord, salesOfMotorcycle } from "../documents/sales";

/** The motorcycles: what the fleet owns, and the terms each one rides on. */

export interface MotorcycleSummary {
  readonly id: string;
  readonly number: number;
  readonly make: string;
  readonly model: string | null;
  readonly plate: string | null;
  readonly status: MotorcycleStatus;
  readonly acquiredOn: BusinessDay;
  readonly enteredServiceOn: BusinessDay | null;
  readonly leftServiceOn: BusinessDay | null;
  readonly purchasePrice: number;
  /** What it had paid back before the books' first day, as the manager said. */
  readonly recoveredBeforeBooks: number;
  /** The capital partner who brought it, whose contribution in kind its price is. */
  readonly contributedBy: { readonly id: string; readonly name: string } | null;
  /** The terms in force on the day asked about: what a day of it is worth. */
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
  /**
   * The stand-down it is in on the day asked about, or null: "au garage
   * depuis le…" is derived from this, never stored.
   */
  readonly standDown: StandDownRecord | null;
  readonly notes: string | null;
  /** Registration papers, insurance, the purchase invoice. */
  readonly attachments: readonly AttachmentSummary[];
}

const MOTORCYCLE_INCLUDE = {
  attachments: ATTACHMENT_SUMMARY,
  contributedBy: { select: { id: true, name: true } },
} as const;

function toMotorcycleView(
  row: Prisma.MotorcycleGetPayload<{ include: typeof MOTORCYCLE_INCLUDE }>,
  terms: TermsRecord | undefined,
  standDown: StandDownRecord | undefined,
): MotorcycleSummary {
  return {
    id: row.id,
    number: row.number,
    make: row.make,
    model: row.model,
    plate: row.plate,
    status: row.status,
    acquiredOn: dateToBusinessDay(row.acquiredOn),
    enteredServiceOn: row.enteredServiceOn ? dateToBusinessDay(row.enteredServiceOn) : null,
    leftServiceOn: row.leftServiceOn ? dateToBusinessDay(row.leftServiceOn) : null,
    purchasePrice: row.purchasePrice,
    recoveredBeforeBooks: row.recoveredBeforeBooks,
    contributedBy: row.contributedBy,
    // Every motorcycle is written with its first terms.
    dailyTarget: terms?.dailyTarget ?? 0,
    maintenanceShare: terms?.maintenanceShare ?? 0,
    standDown: standDown ?? null,
    notes: row.notes,
    attachments: row.attachments,
  };
}

/**
 * A page of the fleet, by fleet number, which no two motorcycles share, each
 * with its terms and its stand-down on `day`.
 */
export async function listMotorcycles(page: Page, day: BusinessDay): Promise<MotorcycleSummary[]> {
  const rows = await prisma.motorcycle.findMany({
    orderBy: { number: "asc" },
    include: MOTORCYCLE_INCLUDE,
    ...cursorPage(page),
  });
  const ids = rows.map((row) => row.id);
  const [terms, standDowns] = await Promise.all([termsInForce(day, ids), standDownsOn(day)]);
  return rows.map((row) => toMotorcycleView(row, terms.get(row.id), standDowns.get(row.id)));
}

/**
 * One motorcycle, with everything its own page shows: who has ridden it and
 * when, most recent first, and what it fetched if it was sold.
 */
export interface MotorcycleRecord extends MotorcycleSummary {
  readonly assignments: readonly {
    readonly id: string;
    readonly driverId: string;
    /** Empty once the driver has been anonymised. */
    readonly driverName: string;
    readonly startsOn: BusinessDay;
    readonly endsOn: BusinessDay | null;
  }[];
  /** The live sale first, then those voided. Empty unless it was sold. */
  readonly sales: readonly SaleRecord[];
  /** Every stand-down it was declared in, voided ones included, the latest first. */
  readonly standDowns: readonly StandDownRecord[];
  /** What it was asked for, from which day, the latest first. */
  readonly terms: readonly TermsRecord[];
}

/**
 * A motorcycle by id, for its own page, as it stands on `day`.
 *
 * The list reads every motorcycle with its attachments and nothing else; a
 * page about one of them wants its riders, its sale, its stand-downs and its
 * terms too, which would be a join per row on the list for facts only one
 * page ever shows.
 */
export async function getMotorcycle(id: string, day: BusinessDay): Promise<MotorcycleRecord> {
  const row = await prisma.motorcycle.findUnique({
    where: { id },
    include: {
      ...MOTORCYCLE_INCLUDE,
      assignments: {
        select: {
          id: true,
          driverId: true,
          startsOn: true,
          endsOn: true,
          driver: { select: { name: true } },
        },
        orderBy: [{ startsOn: "desc" }, { id: "desc" }],
      },
    },
  });
  if (!row) throw notFound("motorcycle.one");
  const [sales, standDowns, terms] = await Promise.all([
    salesOfMotorcycle(id),
    standDownsOf(id),
    termsHistory(id),
  ]);
  const inForce = terms.find((entry) => entry.startsOn <= day) ?? terms.at(-1);
  return {
    ...toMotorcycleView(row, inForce, liveOn(standDowns, day)),
    assignments: row.assignments.map((item) => ({
      id: item.id,
      driverId: item.driverId,
      driverName: item.driver.name,
      startsOn: dateToBusinessDay(item.startsOn),
      endsOn: item.endsOn ? dateToBusinessDay(item.endsOn) : null,
    })),
    sales,
    standDowns,
    terms,
  };
}

export interface MotorcycleChoice {
  readonly id: string;
  readonly number: number;
}

/**
 * Motorcycles a cost, a note, a task or an assignment can still be attached
 * to: the fleet's at the end of `today` (`isOwnedOn`), by the dates like every
 * other screen — never by the status, which kept a motorcycle that had left
 * without a sale on every picker for ever.
 */
export async function selectableMotorcycles(today: BusinessDay): Promise<MotorcycleChoice[]> {
  return motorcyclesWhere((dates) => isOwnedOn(dates, today));
}

/** Every motorcycle whose dates pass `rule`, by fleet number. */
async function motorcyclesWhere(
  rule: (dates: Holding & ServiceWindow) => boolean,
): Promise<MotorcycleChoice[]> {
  const rows = await prisma.motorcycle.findMany({
    select: { id: true, number: true, ...FLEET_DATES },
    orderBy: { number: "asc" },
  });
  return rows
    .filter((row) => rule(fleetDatesOf(row)))
    .map((row) => ({ id: row.id, number: row.number }));
}

/** The next free fleet number, so the form opens on the obvious answer. */
export async function nextMotorcycleNumber(): Promise<number> {
  const highest = await prisma.motorcycle.findFirst({
    select: { number: true },
    orderBy: { number: "desc" },
  });
  return (highest?.number ?? 0) + 1;
}

/** The dates a motorcycle row stores, as the business days the fleet rules read. */
export function fleetDatesOf(row: {
  readonly acquiredOn: Date;
  readonly enteredServiceOn: Date | null;
  readonly leftServiceOn: Date | null;
}): Holding & ServiceWindow {
  return {
    acquiredOn: dateToBusinessDay(row.acquiredOn),
    enteredServiceOn: row.enteredServiceOn ? dateToBusinessDay(row.enteredServiceOn) : null,
    leftServiceOn: row.leftServiceOn ? dateToBusinessDay(row.leftServiceOn) : null,
  };
}

/** What `fleetDatesOf` reads, for a query to select. */
export const FLEET_DATES = {
  acquiredOn: true,
  enteredServiceOn: true,
  leftServiceOn: true,
} as const;

/**
 * The fleet on a given day: the motorcycles it owns at the end of it
 * (`isOwnedOn`, as the capital screen counts them), those of them on the road
 * — in service by their dates and in no stand-down — and those off it.
 *
 * Decided by the dates and the periods, as every report decides it. Counting
 * by a status put a sold motorcycle in the fleet size, and a status with no
 * date could not say which day it was about.
 */
export async function fleetCounts(
  day: BusinessDay,
): Promise<{ total: number; inService: number; standingDown: number }> {
  const [rows, standDowns] = await Promise.all([
    prisma.motorcycle.findMany({ select: { id: true, ...FLEET_DATES } }),
    standDownsOn(day),
  ]);
  const serving = rows.filter((row) => {
    const dates = fleetDatesOf(row);
    return isOwnedOn(dates, day) && isInService(dates, day);
  });
  const standingDown = serving.filter((row) => standDowns.has(row.id)).length;
  return {
    total: rows.filter((row) => isOwnedOn(fleetDatesOf(row), day)).length,
    inService: serving.length - standingDown,
    standingDown,
  };
}

/**
 * A motorcycle as the figures read it: what it cost and its dates. What it
 * owed each day is the calendar's (`fleetCalendar`).
 */
export interface MotorcycleFacts {
  readonly id: string;
  readonly number: number;
  readonly make: string;
  readonly purchasePrice: number;
  readonly recoveredBeforeBooks: number;
  readonly enteredServiceOn: BusinessDay | null;
  readonly leftServiceOn: BusinessDay | null;
}

/**
 * Every motorcycle, by fleet number, as the reports read it.
 *
 * The reports ask the fleet through here rather than querying the table
 * themselves: which motorcycle counted when is the fleet's to say.
 */
export async function motorcyclesForFigures(): Promise<MotorcycleFacts[]> {
  const rows = await prisma.motorcycle.findMany({
    select: {
      id: true,
      number: true,
      make: true,
      purchasePrice: true,
      recoveredBeforeBooks: true,
      enteredServiceOn: true,
      leftServiceOn: true,
    },
    orderBy: { number: "asc" },
  });
  return rows.map((row) => ({
    ...row,
    enteredServiceOn: row.enteredServiceOn ? dateToBusinessDay(row.enteredServiceOn) : null,
    leftServiceOn: row.leftServiceOn ? dateToBusinessDay(row.leftServiceOn) : null,
  }));
}

/**
 * The fleet's value at the end of a day: the purchase price of every
 * motorcycle it owned then (`isOwnedOn`). A motorcycle marked sold with a
 * leaving day still ahead is still owned; one gone by the end of its last day
 * is the cash its sale brought in, and counted as fleet too it would be
 * counted twice. The capital screen and the month statement both read this.
 */
export async function fleetValueOn(day: BusinessDay): Promise<number> {
  const rows = await prisma.motorcycle.findMany({
    select: { purchasePrice: true, ...FLEET_DATES },
  });
  return rows
    .filter((row) => isOwnedOn(fleetDatesOf(row), day))
    .reduce((total, row) => total + row.purchasePrice, 0);
}

/**
 * A validated motorcycle form: with the id of the motorcycle it changes, or, for
 * a new one, the driver who takes it.
 */
/**
 * Refuses a partner newly named as having brought a motorcycle unless they
 * are an active capital partner of the fleet, as a contribution's partner
 * must be. One named before stays named: a partner who has since left still
 * brought it.
 */
async function assertContributor(
  tx: Prisma.TransactionClient,
  motorcycleId: string | null,
  contributedById: string | null,
  fleetId: string,
): Promise<void> {
  if (contributedById === null) return;
  const current = motorcycleId
    ? await tx.motorcycle.findUnique({
        where: { id: motorcycleId },
        select: { contributedById: true },
      })
    : null;
  if (current?.contributedById === contributedById) return;
  await assertActivePartner(tx, contributedById, "contribution", fleetId);
}

export type UpsertMotorcycleInput = Omit<MotorcycleInput, "recoveredBeforeBooks"> & {
  readonly id?: string;
  /** What it had paid back before the books' first day; nothing when left out. */
  readonly recoveredBeforeBooks?: number;
  /**
   * The first rider, for a motorcycle being added. Their assignment starts the
   * day the motorcycle starts working — the day it entered service, or the day
   * it was bought while it has not — and is written with the motorcycle, in
   * the same transaction. A correction never carries one: who rides a
   * motorcycle already in the fleet is changed through `replaceDriver`.
   */
  readonly riderId?: string | null | undefined;
  /** Why the motorcycle is being corrected. Required when `id` is set. */
  readonly reason?: string;
  /**
   * The open tasks to close with a correction that takes the motorcycle out
   * of the fleet — the ones its form listed, ticked. Ignored otherwise.
   */
  readonly closeTaskIds?: readonly string[];
  /**
   * The day a corrected target and share apply from: today when it is left
   * out. Earlier, it rewrites what the days since were asked; later, it is a
   * plan (`writeMotorcycleTerms`).
   */
  readonly termsFrom?: BusinessDay | null | undefined;
};

/**
 * Adds a motorcycle to the fleet, or changes one already in it.
 *
 * Its service dates decide which days its takings may land on. Moving them so
 * that takings already recorded fall outside is refused: those takings reached
 * the cash box, and a motorcycle "not yet in service" on a day it brought in
 * money is a report that disagrees with the cash book. When it leaves the fleet
 * the rider still assigned to it stops riding it on that day, or the next
 * driver could never be put on another motorcycle's dates.
 *
 * Every date is one that has happened: bought, on the road, gone. A service
 * date filled in ahead would count days towards a target before the motorcycle
 * could earn them. The refusal names the field the day came from.
 *
 * Its daily target and maintenance share are dated terms of their own: a new
 * motorcycle rides on them from the day it starts working, and figures that
 * differ on a correction apply from the day the form names, today unless it
 * says otherwise (`writeMotorcycleTerms`) — the days before it keep what was
 * asked of them. Leaving the fleet ends any
 * stand-down still running, on the same day.
 *
 * A motorcycle whose sale is recorded stays sold, on or before the day of that
 * sale, until the sale is voided: marked back in service, the fleet screen
 * would hide the sale and the capital screen count its purchase price again.
 *
 * Leaving the fleet closes, in the same transaction, the open tasks the form
 * listed and the manager left ticked (`closeTasksOf`), with the reason given
 * for the correction; its other tasks stop being asked of anyone anyway.
 *
 * Answers with the motorcycle's id, so the form that adds one can open its
 * page rather than the list it has to be found in.
 */
export async function upsertMotorcycle(
  input: UpsertMotorcycleInput,
  actor: Actor,
  today: BusinessDay,
  now: Date = new Date(),
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  if (input.id && input.riderId) {
    throw invalidInput(
      "errors.INVALID_INPUT",
      "A rider is set on a motorcycle being added, never on a correction",
    );
  }
  for (const [field, day] of [
    ["acquiredOn", input.acquiredOn],
    ["enteredServiceOn", input.enteredServiceOn],
    ["leftServiceOn", input.leftServiceOn],
  ] as const) {
    if (day) assertNotInTheFuture(day, today, field);
  }
  // No floor at the books' first day: the day a motorcycle was bought or put
  // on the road is the fleet's history, and a fleet opens its books owning
  // motorcycles bought long before. Its days are owed from the first day only.
  const id = input.id;
  const reason = id ? requireChangeReason(input.reason) : null;

  const data = {
    number: input.number,
    make: input.make,
    model: input.model ?? null,
    plate: input.plate ?? null,
    status: input.status,
    acquiredOn: businessDayToDate(input.acquiredOn),
    enteredServiceOn: input.enteredServiceOn ? businessDayToDate(input.enteredServiceOn) : null,
    leftServiceOn: input.leftServiceOn ? businessDayToDate(input.leftServiceOn) : null,
    purchasePrice: input.purchasePrice,
    recoveredBeforeBooks: input.recoveredBeforeBooks ?? 0,
    contributedById: input.contributedById ?? null,
    notes: input.notes ?? null,
  };
  const figures = { dailyTarget: input.dailyTarget, maintenanceShare: input.maintenanceShare };

  try {
    return await prisma.$transaction(async (tx) => {
      if (id && reason) {
        // The row lock waits for takings being recorded for this motorcycle
        // (they hold it shared), so the count behind the facts check sees
        // every one of them.
        await updateMasterData(tx, MOTORCYCLE, id, { actorId: actor.id, reason }, async () => {
          await assertContributor(tx, id, data.contributedById, actor.fleetId);
          await assertMotorcycleFactsAllowed(tx, id, {
            number: input.number,
            status: input.status,
            acquiredOn: input.acquiredOn,
            enteredServiceOn: input.enteredServiceOn ?? null,
            leftServiceOn: input.leftServiceOn ?? null,
          });
          return tx.motorcycle.update({ where: { id }, data });
        });
        const termsFrom = input.termsFrom ?? today;
        const inForce = (await termsInForce(termsFrom, [id], tx)).get(id);
        if (
          inForce?.dailyTarget !== figures.dailyTarget ||
          inForce.maintenanceShare !== figures.maintenanceShare
        ) {
          await writeMotorcycleTerms(
            tx,
            { motorcycleId: id, startsOn: termsFrom, ...figures },
            actor.id,
            reason,
          );
        }
        if (input.leftServiceOn) {
          await closeAssignments(tx, { motorcycleId: id }, input.leftServiceOn, actor.id, reason);
          await closeTasksOf(tx, { motorcycleId: id }, input.closeTaskIds ?? [], {
            actorId: actor.id,
            reason,
            now,
          });
          await closeStandDowns(tx, id, input.leftServiceOn, actor.id, reason);
        }
        return { id };
      }
      await assertContributor(tx, null, data.contributedById, actor.fleetId);
      const created = await createMasterData(tx, MOTORCYCLE, actor.id, () =>
        tx.motorcycle.create({ data }),
      );
      // The first terms speak for every day before them too, so a motorcycle
      // on the road before the books' first day takes them from that day: a
      // setting is dated within the books, the motorcycle's history is not.
      const onTheRoad = input.enteredServiceOn ?? input.acquiredOn;
      const booksStartOn = await activityStartIn(tx);
      await writeMotorcycleTerms(
        tx,
        {
          motorcycleId: created.id,
          startsOn: onTheRoad < booksStartOn ? booksStartOn : onTheRoad,
          ...figures,
        },
        actor.id,
        null,
      );
      if (input.riderId) {
        await openAssignment(
          tx,
          {
            motorcycleId: created.id,
            driverId: input.riderId,
            startsOn: input.enteredServiceOn ?? input.acquiredOn,
          },
          actor.id,
        );
      }
      return { id: created.id };
    });
  } catch (error) {
    rethrowNumberTaken(error, input.number);
  }
}

/**
 * Puts a motorcycle back as a change on its trail found it, for
 * `revertChange`: the same checks as a form's correction, behind the same
 * lock, and the same consequence — a motorcycle put back as gone ends the
 * rides and the stand-downs still running past that day. Recorded as a
 * REVERT, with the row it replaced as its `before`, so the revert can be
 * reverted in turn.
 *
 * A trail written before states were dated may carry a target, a share, or a
 * status of IN_REPAIR or GROUNDED. The first two are terms now, with a trail
 * of their own; the status is put back as what it still says — sold, or in
 * the fleet — since being off the road is a stand-down of its own.
 */
export async function restoreMotorcycle({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const facts = {
    number: restoredNumber(snapshot.number),
    status: (restoredText(snapshot.status) === "SOLD" ? "SOLD" : "ACTIVE") as MotorcycleStatus,
    acquiredOn: restoredDay(snapshot.acquiredOn),
    enteredServiceOn: restoredOptionalDay(snapshot.enteredServiceOn),
    leftServiceOn: restoredOptionalDay(snapshot.leftServiceOn),
  };
  for (const field of ["acquiredOn", "enteredServiceOn", "leftServiceOn"] as const) {
    const day = facts[field];
    if (day) assertNotInTheFuture(day, today, field);
  }
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  try {
    await prisma.$transaction(async (tx) => {
      await updateMasterData(tx, MOTORCYCLE, id, change, async () => {
        await assertMotorcycleFactsAllowed(tx, id, facts);
        return tx.motorcycle.update({
          where: { id },
          data: {
            number: facts.number,
            make: restoredText(snapshot.make),
            model: restoredOptionalText(snapshot.model),
            plate: restoredOptionalText(snapshot.plate),
            status: facts.status,
            acquiredOn: businessDayToDate(facts.acquiredOn),
            enteredServiceOn: facts.enteredServiceOn
              ? businessDayToDate(facts.enteredServiceOn)
              : null,
            leftServiceOn: facts.leftServiceOn ? businessDayToDate(facts.leftServiceOn) : null,
            purchasePrice: restoredNumber(snapshot.purchasePrice),
            // A change trailed before the column existed said nothing of it.
            recoveredBeforeBooks:
              snapshot.recoveredBeforeBooks === undefined
                ? 0
                : restoredNumber(snapshot.recoveredBeforeBooks),
            contributedById: restoredOptionalText(snapshot.contributedById),
            notes: restoredOptionalText(snapshot.notes),
          },
        });
      });
      if (facts.leftServiceOn) {
        await closeAssignments(tx, { motorcycleId: id }, facts.leftServiceOn, actor.id, reason);
        await closeStandDowns(tx, id, facts.leftServiceOn, actor.id, reason);
      }
    });
  } catch (error) {
    rethrowNumberTaken(error, facts.number);
  }
}

/** Rethrows a failed write, with a fleet number already taken said as such. */
function rethrowNumberTaken(error: unknown, number: number): never {
  if (isUniqueViolation(error, "number")) {
    throw conflict("motorcycle.numberTaken", `Motorcycle ${number} already exists`, { number });
  }
  throw error;
}

/**
 * Whether these motorcycle facts may land on an existing row: a form's
 * correction and a restore refuse the same impossibilities (takings outside
 * the service window, a live sale contradicted by status or dates).
 */
async function assertMotorcycleFactsAllowed(
  tx: Prisma.TransactionClient,
  motorcycleId: string,
  facts: {
    readonly number: number;
    readonly status: MotorcycleStatus;
    readonly acquiredOn: BusinessDay;
    readonly enteredServiceOn: BusinessDay | null;
    readonly leftServiceOn: BusinessDay | null;
  },
): Promise<void> {
  const enteredServiceOn = facts.enteredServiceOn
    ? businessDayToDate(facts.enteredServiceOn)
    : null;
  const leftServiceOn = facts.leftServiceOn ? businessDayToDate(facts.leftServiceOn) : null;

  const outside = await tx.revenue.count({
    where: {
      motorcycleId,
      voidedAt: null,
      OR: [
        ...(enteredServiceOn ? [{ date: { lt: enteredServiceOn } }] : [{}]),
        ...(leftServiceOn ? [{ date: { gt: leftServiceOn } }] : []),
      ],
    },
  });
  if (outside > 0) {
    throw invalidInput(
      "validation.revenueOutsideService",
      "Recorded takings would fall outside the motorcycle's service dates",
      { number: facts.number },
    );
  }

  // A sale holds the same row lock while it is recorded, so none can land
  // between this read and the update when the caller locked the motorcycle.
  const sale = await tx.motorcycleSale.findFirst({
    where: { motorcycleId, voidedAt: null },
    select: { date: true },
  });
  if (sale) assertCoherentWithSale(facts, dateToBusinessDay(sale.date));
}

/** A motorcycle with a live sale is sold, gone by the day of the sale, and bought before it. */
function assertCoherentWithSale(
  input: {
    readonly number: number;
    readonly status: MotorcycleStatus;
    readonly acquiredOn: BusinessDay;
    readonly leftServiceOn: BusinessDay | null;
  },
  soldOn: BusinessDay,
): void {
  const params = { number: input.number, day: soldOn };
  if (input.status !== "SOLD") {
    throw conflict("motorcycle.saleStillLive", "A motorcycle with a live sale stays sold", params);
  }
  if (!input.leftServiceOn || input.leftServiceOn > soldOn) {
    throw invalidInput("motorcycle.exitAfterSale", "It cannot leave after its sale", params);
  }
  if (input.acquiredOn > soldOn) {
    throw invalidInput(
      "motorcycle.acquiredAfterSale",
      "It cannot be bought after its sale",
      params,
    );
  }
}

const MOTORCYCLE: MasterData<MotorcycleModel> = {
  table: "motorcycles",
  entityType: "Motorcycle",
  missing: "motorcycle.one",
  find: (tx, id) => tx.motorcycle.findUnique({ where: { id } }),
};

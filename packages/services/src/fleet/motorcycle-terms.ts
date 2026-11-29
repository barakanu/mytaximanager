import { type MotorcycleTermsModel, type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import { type BusinessDay, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { conflict, notFound } from "@mtm/domain/errors";
import type { MotorcycleTermsInput } from "@mtm/domain/validation";
import { type SnapshotRestore, restoredNumber } from "../audit/snapshot-values";
import { assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { activityStartIn, assertNotBeforeActivityStart } from "../shared/activity-start";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";

/**
 * What a day of a motorcycle is worth, from a day: its daily target and its
 * maintenance share.
 *
 * The terms in force on a day are the latest starting on or before it, and
 * the first ones for a day before them all. A change says from when — today
 * by default — so a closed period keeps the target it was asked for: an
 * unrecorded day of June is read at June's target, and a revenue row still
 * freezes the target it was recorded against. Terms from a day that already
 * starts some correct those in place. A plan may lie ahead: a target raised
 * from next Monday is asked of nobody until then. The share stays below the
 * target: the input schema says so on its field, and the database holds it.
 */

export interface TermsRecord {
  readonly id: string;
  readonly motorcycleId: string;
  readonly startsOn: BusinessDay;
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
}

function toTermsView(row: MotorcycleTermsModel): TermsRecord {
  return {
    id: row.id,
    motorcycleId: row.motorcycleId,
    startsOn: dateToBusinessDay(row.startsOn),
    dailyTarget: row.dailyTarget,
    maintenanceShare: row.maintenanceShare,
  };
}

/** A motorcycle's terms, the latest first: the history of what it was asked for. */
export async function termsHistory(motorcycleId: string): Promise<TermsRecord[]> {
  const rows = await prisma.motorcycleTerms.findMany({
    where: { motorcycleId },
    orderBy: { startsOn: "desc" },
  });
  return rows.map(toTermsView);
}

/**
 * The terms in force on `day` for each motorcycle, keyed by motorcycle:
 * the latest begun by then, or the first ones before them all. `client` is
 * the caller's transaction when the terms judge a write.
 */
export async function termsInForce(
  day: BusinessDay,
  motorcycleIds?: readonly string[],
  client: Prisma.TransactionClient = prisma,
): Promise<Map<string, TermsRecord>> {
  const rows = await client.motorcycleTerms.findMany({
    where: motorcycleIds ? { motorcycleId: { in: [...motorcycleIds] } } : {},
    orderBy: { startsOn: "asc" },
  });
  const date = businessDayToDate(day).getTime();
  const inForce = new Map<string, TermsRecord>();
  for (const row of rows) {
    const known = inForce.get(row.motorcycleId);
    // Ordered by first day: the first row stands until a later one has begun.
    if (!known || row.startsOn.getTime() <= date) inForce.set(row.motorcycleId, toTermsView(row));
  }
  return inForce;
}

/**
 * Writes a motorcycle's terms from a day, inside the caller's transaction:
 * new terms from a new day, or those already starting that day corrected in
 * place — and nothing at all when they already say the same. The motorcycle's
 * row is taken first: takings being recorded for it hold that row shared
 * while they are judged against its terms, so none is judged against terms
 * this is replacing.
 */
export async function writeMotorcycleTerms(
  tx: Prisma.TransactionClient,
  input: Omit<MotorcycleTermsInput, "reason">,
  actorId: string,
  reason: string | null,
): Promise<{ readonly id: string }> {
  await lockRow(tx, "motorcycles", input.motorcycleId);
  const exists = await tx.motorcycle.count({ where: { id: input.motorcycleId } });
  if (exists === 0) throw notFound("motorcycle.one");

  assertNotBeforeActivityStart(input.startsOn, await activityStartIn(tx), "startsOn");
  const startsOn = businessDayToDate(input.startsOn);
  const same = await tx.motorcycleTerms.findUnique({
    where: { motorcycleId_startsOn: { motorcycleId: input.motorcycleId, startsOn } },
    select: { id: true },
  });
  const figures = { dailyTarget: input.dailyTarget, maintenanceShare: input.maintenanceShare };
  if (same) {
    await updateMasterData(tx, TERMS, same.id, { actorId, reason }, (before) =>
      before.dailyTarget === figures.dailyTarget &&
      before.maintenanceShare === figures.maintenanceShare
        ? Promise.resolve(null)
        : tx.motorcycleTerms.update({ where: { id: same.id }, data: figures }),
    );
    return { id: same.id };
  }
  try {
    const created = await createMasterData(
      tx,
      TERMS,
      actorId,
      () =>
        tx.motorcycleTerms.create({
          data: { motorcycleId: input.motorcycleId, startsOn, ...figures },
        }),
      reason,
    );
    return { id: created.id };
  } catch (error) {
    rethrowSameDay(error);
  }
}

/**
 * Puts terms back as a change on their trail found them, for `revertChange`:
 * the two figures, from the same day, for the same motorcycle. Recorded as a
 * REVERT.
 */
export async function restoreMotorcycleTerms({
  id,
  snapshot,
  reason,
  actor,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const figures = {
    dailyTarget: restoredNumber(snapshot.dailyTarget),
    maintenanceShare: restoredNumber(snapshot.maintenanceShare),
  };
  await prisma.$transaction(async (tx) => {
    const row = await tx.motorcycleTerms.findUnique({
      where: { id },
      select: { motorcycleId: true },
    });
    if (!row) throw notFound("motorcycleTerms.one");
    await lockRow(tx, "motorcycles", row.motorcycleId);
    await updateMasterData(tx, TERMS, id, { actorId: actor.id, reason, action: "REVERT" }, () =>
      tx.motorcycleTerms.update({ where: { id }, data: figures }),
    );
  });
}

/** Two sets of terms from one day, written at once: the second is told to try again. */
function rethrowSameDay(error: unknown): never {
  if (isUniqueViolation(error, "startsOn")) {
    throw conflict("errors.CONFLICT", "Terms from that day were written at the same moment");
  }
  throw error;
}

const TERMS: MasterData<MotorcycleTermsModel> = {
  table: "motorcycle_terms",
  entityType: "MotorcycleTerms",
  missing: "motorcycleTerms.one",
  find: (tx, id) => tx.motorcycleTerms.findUnique({ where: { id } }),
};

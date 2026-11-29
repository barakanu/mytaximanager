import { type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type OperatingTerms,
  businessDayToDate,
  dateToBusinessDay,
  draftSaleEntry,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { type SaleInput, saleInputSchema } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import { snapshotDay } from "../audit/snapshot-values";
import {
  type Lineage,
  type Succession,
  type VoidRules,
  correctionOf,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidDocument,
} from "./lineage";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";

/**
 * The price a motorcycle that left the fleet was sold for.
 *
 * Capital coming back, not takings: a `SALE` ledger line puts it in an account,
 * the motorcycle's profitability counts it towards paying the launch back, and
 * the operating result never sees it. Only a motorcycle marked sold can have
 * one, and only one live at a time — a sale recorded in error is voided like
 * any other document, and may then be recorded again.
 */

const SALE_SELECTION = {
  id: true,
  date: true,
  amount: true,
  account: true,
  note: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  createdAt: true,
  voidedAt: true,
  voidReason: true,
  motorcycle: { select: { id: true, number: true, make: true } },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
} satisfies Prisma.MotorcycleSaleSelect;

export type SaleRecord = Prisma.MotorcycleSaleGetPayload<{ select: typeof SALE_SELECTION }>;

export interface RecordSaleResult {
  readonly sale: SaleRecord;
  readonly alreadyRecorded: boolean;
}

/** How a sale is voided: its motorcycle held first, as every sale write holds it. */
function saleVoid(id: string): VoidRules {
  return {
    lockFirst: async (tx) => {
      const target = await tx.motorcycleSale.findUnique({
        where: { id },
        select: { motorcycleId: true },
      });
      if (target) await lockRow(tx, "motorcycles", target.motorcycleId);
    },
  };
}

/**
 * The one body that writes a sale, for a first entry, a correction and a
 * revert alike: judged behind the motorcycle's lock, stored, posted, and, for
 * a successor, recorded in the trail.
 */
async function writeSale(
  tx: Prisma.TransactionClient,
  input: SaleInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<SaleRecord> {
  await lockSoldMotorcycle(tx, input.motorcycleId, input.date);
  const created = await tx.motorcycleSale.create({
    data: {
      motorcycleId: input.motorcycleId,
      date: businessDayToDate(input.date),
      amount: input.amount,
      account: input.account,
      note: input.note ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: SALE_SELECTION,
  });
  await postLedgerLines(
    tx,
    [
      draftSaleEntry({
        id: created.id,
        date: input.date,
        amount: input.amount,
        account: input.account,
      }),
    ],
    actor.id,
  );
  await recordSuccession(tx, "sale", created.id, actor.id, lineage);
  return created;
}

/**
 * A sale write, once however often it arrives. One mutation id, one sale: the
 * same motorcycle, day, amount and account — and, for a successor, the same
 * place in its lineage. A second live sale of the motorcycle is refused by
 * name, whichever path tried to write it.
 */
async function saleOnce(
  input: SaleInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<SaleRecord>,
): Promise<RecordSaleResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.motorcycleSale.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: SALE_SELECTION,
      }),
    storedFacts: (stored) => ({
      motorcycleId: stored.motorcycle.id,
      date: stored.date,
      amount: stored.amount,
      account: stored.account,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      motorcycleId: input.motorcycleId,
      date: input.date,
      amount: input.amount,
      account: input.account,
      ...succession,
    },
    day: input.date,
    replay: (stored) => stored,
    write: (terms) => prisma.$transaction((tx) => write(tx, terms)),
    refused: async (error) => {
      if (isUniqueViolation(error, "motorcycle_sales_one_live_per_motorcycle")) {
        const motorcycle = await prisma.motorcycle.findUnique({
          where: { id: input.motorcycleId },
          select: { number: true },
        });
        const number = motorcycle?.number ?? 0;
        throw conflict("sale.alreadyRecorded", "This motorcycle's sale is already recorded", {
          number,
        });
      }
    },
  });
  return { sale: result, alreadyRecorded };
}

export async function recordMotorcycleSale(
  input: SaleInput,
  actor: Actor,
): Promise<RecordSaleResult> {
  await assertFleetManager(actor);
  return saleOnce(input, {}, (tx) => writeSale(tx, input, actor));
}

/**
 * Locks a motorcycle and judges a sale of it on `day`.
 *
 * The lock is held while the sale is judged, so the motorcycle's status and
 * dates cannot change between the check and the write. Recording, correcting
 * and restoring a sale all judge it here, so each is refused with a key rather
 * than by the database.
 */
async function lockSoldMotorcycle(
  tx: Prisma.TransactionClient,
  motorcycleId: string,
  day: BusinessDay,
): Promise<void> {
  await lockRow(tx, "motorcycles", motorcycleId);
  const motorcycle = await tx.motorcycle.findUnique({
    where: { id: motorcycleId },
    select: { number: true, status: true, acquiredOn: true, leftServiceOn: true },
  });
  if (!motorcycle) throw notFound("motorcycle.one");
  // Sold means gone: the database holds a sold motorcycle to a leaving day,
  // and the sale is dated on it or after. A sale dated while it was still in
  // the fleet would let takings be recorded after the price.
  if (motorcycle.status !== "SOLD" || !motorcycle.leftServiceOn) {
    throw conflict("sale.notSold", `Motorcycle ${motorcycle.number} is not marked as sold`, {
      number: motorcycle.number,
    });
  }
  if (day < dateToBusinessDay(motorcycle.acquiredOn)) {
    throw invalidInput(
      "sale.beforeAcquisition",
      `Motorcycle ${motorcycle.number} cannot be sold before it was bought`,
      { number: motorcycle.number },
    );
  }
  const leftOn = dateToBusinessDay(motorcycle.leftServiceOn);
  if (day < leftOn) {
    throw invalidInput(
      "sale.beforeLeavingService",
      `Motorcycle ${motorcycle.number} was still in the fleet on ${day}`,
      { number: motorcycle.number, day: leftOn },
    );
  }
}

export async function getSale(id: string): Promise<SaleRecord> {
  const row = await prisma.motorcycleSale.findUnique({ where: { id }, select: SALE_SELECTION });
  if (!row) throw notFound("sale.one");
  return row;
}

/** Voids a sale recorded in error; its ledger line is reversed on the day of the correction. */
export async function voidMotorcycleSale(
  saleId: string,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({
    ...saleVoid(saleId),
    document: "sale",
    id: saleId,
    reason,
    actorId: actor.id,
  });
}

/**
 * Replaces a live sale with corrected facts under the same lineage.
 *
 * The motorcycle must still be marked sold — the same checks as recording a
 * sale — and the successor keeps the lineage so history reads as one sale.
 */
export async function correctMotorcycleSale(
  saleId: string,
  input: SaleInput,
  reason: string,
  actor: Actor,
): Promise<RecordSaleResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return saleOnce(input, { correctsId: saleId }, async (tx, terms) => {
    await lockSoldMotorcycle(tx, input.motorcycleId, input.date);
    const lineage = await correctionOf(tx, {
      ...saleVoid(saleId),
      document: "sale",
      id: saleId,
      reason: changeReason,
      actorId: actor.id,
      terms,
      // Behind the sale's lock: only the motorcycle locked above may have its
      // sale corrected here, or a request naming another motorcycle would void
      // a sale nobody locked and move it across.
      judge: async (inner) => {
        const target = await inner.motorcycleSale.findUnique({
          where: { id: saleId },
          select: { motorcycleId: true },
        });
        if (target?.motorcycleId !== input.motorcycleId) throw notFound("sale.one");
      },
    });
    return writeSale(tx, input, actor, lineage);
  });
}

/**
 * Writes a sale of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. A sale of another lineage recorded since is refused
 * by name, the way a second sale is.
 */
export async function restoreMotorcycleSale(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordSaleResult> {
  await assertFleetManager(actor);
  const input = restoredInput(saleInputSchema, {
    clientMutationId,
    motorcycleId: snapshot.motorcycleId,
    date: snapshotDay(snapshot.date),
    amount: snapshot.amount,
    account: snapshot.account,
    note: snapshot.note,
  });
  return saleOnce(input, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "sale",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: saleVoid,
    });
    return writeSale(tx, input, actor, lineage);
  });
}

/** The live sale first, then those voided, most recent first. */
const SALES_ORDER = [
  { voidedAt: { sort: "desc", nulls: "first" } },
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.MotorcycleSaleOrderByWithRelationInput[];

/**
 * Every sale of one motorcycle, the live one first, then those voided. Bounded
 * by the motorcycle: it is sold once, and a sale recorded in error is voided
 * and recorded again a handful of times at most.
 */
export async function salesOfMotorcycle(motorcycleId: string): Promise<SaleRecord[]> {
  return prisma.motorcycleSale.findMany({
    where: { motorcycleId },
    select: SALE_SELECTION,
    orderBy: SALES_ORDER,
  });
}

/**
 * The sales of each motorcycle, the live ones first, then those voided, most
 * recent first — at most `limit` in all, so the oldest voided sales are the
 * first left out.
 */
export async function salesByMotorcycle(limit: number): Promise<Map<string, SaleRecord[]>> {
  const rows = await prisma.motorcycleSale.findMany({
    select: SALE_SELECTION,
    orderBy: SALES_ORDER,
    take: limit,
  });
  const byMotorcycle = new Map<string, SaleRecord[]>();
  for (const row of rows) {
    const bucket = byMotorcycle.get(row.motorcycle.id);
    if (bucket) bucket.push(row);
    else byMotorcycle.set(row.motorcycle.id, [row]);
  }
  return byMotorcycle;
}

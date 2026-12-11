import { Prisma, prisma } from "@mtm/database";
import { type BusinessDay, type OperatingTerms } from "@mtm/domain";
import { type MutationFact, type NotFoundSubject, conflict, notFound } from "@mtm/domain/errors";
import { type AuditEntityType } from "../audit/columns";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { type LedgerSource, reverseEntriesOf } from "../ledger/write-path";
import { correctionMoment, operatingTerms } from "../shared/terms";
export { restoredInput } from "./restored-input";

/**
 * How a money document is voided, corrected and restored.
 *
 * A money document is never edited: a void flags it and reverses its lines,
 * and a correction or a revert voids the live record of a lineage and writes a
 * successor under the same lineage. The sequences live here once; each document
 * says only what it locks first and what it checks (`VoidRules`), and writes
 * its successor through its own `writeX`.
 */

/**
 * What a correction or a revert adds to the facts a request is compared on.
 *
 * A correction names the record it replaces; a revert the lineage it restores.
 * A mutation id already spent on another succession is a different write, and
 * is refused like any other reuse. The stored side reads the same columns.
 */
export interface Succession {
  readonly correctsId?: string;
  readonly lineageId?: string;
}

export function storedSuccession(
  stored: { readonly correctsId: string | null; readonly lineageId: string },
  asked: Succession,
): Readonly<Record<string, MutationFact>> {
  return {
    ...("correctsId" in asked ? { correctsId: stored.correctsId } : {}),
    ...("lineageId" in asked ? { lineageId: stored.lineageId } : {}),
  };
}

/**
 * Every kind of record that is voided rather than edited: where it lives, what
 * its lines name it by, what a missing one is called, and what the trail calls
 * it. The one map from a money document to its storage — the history's
 * "which document is live" and the revert's dispatch read it too.
 */
const VOIDABLE = {
  revenue: {
    table: "revenues",
    source: "revenueId",
    missing: "ledgerKind.REVENUE",
    entityType: "Revenue",
  },
  expense: {
    table: "expenses",
    source: "expenseId",
    missing: "expense.one",
    entityType: "Expense",
  },
  contribution: {
    table: "contributions",
    source: "contributionId",
    missing: "contribution.one",
    entityType: "Contribution",
  },
  repayment: {
    table: "repayments",
    source: "repaymentId",
    missing: "debt.repayment",
    entityType: "Repayment",
  },
  debt: {
    table: "debts",
    source: "debtId",
    missing: "debt.one",
    entityType: "Debt",
  },
  sale: {
    table: "motorcycle_sales",
    source: "saleId",
    missing: "sale.one",
    entityType: "Sale",
  },
  payout: {
    table: "payouts",
    source: "payoutId",
    missing: "payout.one",
    entityType: "Payout",
  },
  cashCount: {
    table: "cash_counts",
    source: "cashCountId",
    missing: "cashCount.one",
    entityType: "CashCount",
  },
} as const satisfies Record<
  string,
  { table: string; source: string; missing: NotFoundSubject; entityType: AuditEntityType }
>;

export type MoneyDocument = keyof typeof VOIDABLE;

/** The money document an audited entity is, or null for anything else. */
export function documentOfEntity(entityType: AuditEntityType): MoneyDocument | null {
  const found = Object.entries(VOIDABLE).find(([, spec]) => spec.entityType === entityType);
  return found ? (found[0] as MoneyDocument) : null;
}

/** A table name for SQL, from the constant map above and nowhere else. */
function tableOf(document: MoneyDocument): Prisma.Sql {
  return Prisma.raw(`"${VOIDABLE[document].table}"`);
}

/**
 * What a document checks, and locks, before it is voided.
 *
 * Said once per document and used by its void, its correction and its revert
 * alike, so the three take their locks in the same order: the row the record
 * hangs on (its motorcycle, its debt) first, then the record itself.
 */
export interface VoidRules {
  /** Locks taken before the record's own, in the order every writer takes them. */
  readonly lockFirst?: (tx: Prisma.TransactionClient) => Promise<void>;
  /** Checks made behind the record's lock, on the record as locked, before anything is written. */
  readonly judge?: (tx: Prisma.TransactionClient, document: Prisma.JsonObject) => Promise<void>;
  /**
   * Work after this record is flagged void, still in the same transaction:
   * an expense on credit voids its supplier debt here, so the two never
   * diverge.
   */
  readonly afterVoid?: (
    tx: Prisma.TransactionClient,
    document: Prisma.JsonObject,
    by: Pick<VoidSpec, "reason" | "actorId" | "terms">,
  ) => Promise<void>;
  /** When the reversal is about another day than the correction's: read off the locked record. */
  readonly reversalDay?: (document: Prisma.JsonObject) => BusinessDay;
}

interface VoidSpec extends VoidRules {
  readonly document: MoneyDocument;
  readonly id: string;
  readonly reason: string;
  readonly actorId: string;
  /** Read before the transaction opened; the moment is a clock reading against them. */
  readonly terms: OperatingTerms;
}

interface Voided {
  /** The instant of the void, the one its reversals' day was read from. */
  readonly at: Date;
  readonly lineageId: string;
  /** The live row as the trail keeps it, before the void flag was written. */
  readonly before: Prisma.JsonObject;
}

/**
 * Voids a record inside the caller's transaction: lock, judge, reverse, flag.
 * The audit event is the caller's — a void (`voidWithEvent`), or the
 * correction or revert the void is the first half of.
 */
async function voidInTransaction(tx: Prisma.TransactionClient, spec: VoidSpec): Promise<Voided> {
  const { source, missing, entityType } = VOIDABLE[spec.document];
  const reason = requireChangeReason(spec.reason);

  await spec.lockFirst?.(tx);
  const [row] = await tx.$queryRaw<{ doc: Prisma.JsonObject }[]>`
    SELECT to_jsonb(t) AS doc FROM ${tableOf(spec.document)} t
    WHERE id = ${spec.id}::uuid FOR NO KEY UPDATE
  `;
  if (!row) throw notFound(missing);
  await spec.judge?.(tx, row.doc);

  if (row.doc.voidedAt) {
    throw conflict("correction.alreadyVoided", `This ${spec.document} is already voided`);
  }

  const correction = correctionMoment(spec.terms);
  await reverseEntriesOf(
    tx,
    { [source]: spec.id } as LedgerSource,
    spec.reversalDay?.(row.doc) ?? correction.day,
    {
      actorId: spec.actorId,
      note: reason,
    },
  );
  await tx.$executeRaw`
    UPDATE ${tableOf(spec.document)}
    SET "voidedAt" = ${correction.at}, "voidedById" = ${spec.actorId}::uuid, "voidReason" = ${reason}
    WHERE id = ${spec.id}::uuid
  `;
  await spec.afterVoid?.(tx, row.doc, { reason, actorId: spec.actorId, terms: spec.terms });
  return {
    at: correction.at,
    lineageId: String(row.doc.lineageId),
    before: snapshotFor(entityType, row.doc),
  };
}

/**
 * Voids a record and puts its VOID on the trail, inside the caller's
 * transaction: a void of its own (`voidDocument`), or the one another
 * record's void carries with it — a cost on credit and its supplier debt.
 */
export async function voidWithEvent(tx: Prisma.TransactionClient, spec: VoidSpec): Promise<void> {
  const reason = requireChangeReason(spec.reason);
  const voided = await voidInTransaction(tx, spec);
  await recordAuditEvent(tx, {
    actorId: spec.actorId,
    action: "VOID",
    entityType: VOIDABLE[spec.document].entityType,
    entityId: spec.id,
    reason,
    lineageId: voided.lineageId,
    before: voided.before,
    after: {
      ...voided.before,
      voidedAt: voided.at.toISOString(),
      voidedById: spec.actorId,
      voidReason: reason,
    },
  });
}

/**
 * Voids a record: the row is kept and flagged, and its lines are offset by
 * their opposites.
 *
 * Every kind of record goes through here, in the same order. The record is
 * locked, so two voids racing each other end with one correction and one
 * refusal. Its own checks run behind that lock. The moment of the correction
 * is read inside the transaction, after the lock was granted — a void that
 * waited across midnight is dated the day it happened — and the reversals are
 * posted through the closing like any other line. The operating terms that
 * moment is read against are read once, before the transaction opens.
 *
 * Answers nothing: a void has no figure of its own to hand back, and a caller
 * that needs the record afterwards reads it the way every screen does.
 */
export async function voidDocument(spec: Omit<VoidSpec, "terms">): Promise<void> {
  const reason = requireChangeReason(spec.reason);
  const terms = await operatingTerms();
  await prisma.$transaction((tx) => voidWithEvent(tx, { ...spec, reason, terms }));
}

// ------------------------------------------------------------------ Lineage

/**
 * Where a successor stands: the lineage it joins, the record it follows, and
 * the event that says why. A first record has none.
 */
export interface Lineage {
  readonly action: "CORRECT" | "REVERT";
  readonly lineageId: string;
  /** The voided record this one follows, or null when none was ever voided. */
  readonly correctsId: string | null;
  readonly reason: string;
  /** The live record this one replaced, as the trail keeps it; null when none was live. */
  readonly replaced: Prisma.JsonObject | null;
}

/**
 * Voids the record a correction replaces, inside the correction's
 * transaction, and answers where its successor stands.
 */
export async function correctionOf(tx: Prisma.TransactionClient, spec: VoidSpec): Promise<Lineage> {
  const voided = await voidInTransaction(tx, spec);
  return {
    action: "CORRECT",
    lineageId: voided.lineageId,
    correctsId: spec.id,
    reason: requireChangeReason(spec.reason),
    replaced: voided.before,
  };
}

interface RestorationSpec {
  readonly document: MoneyDocument;
  readonly lineageId: string;
  readonly reason: string;
  readonly actorId: string;
  readonly terms: OperatingTerms;
  /** How the live record of the lineage is voided, if one is live. */
  readonly rules: (id: string) => VoidRules;
}

/**
 * Voids whatever record of a lineage is still live, inside the revert's own
 * transaction — so a restore that is then refused leaves it standing rather
 * than voided with no successor — and answers where the restored record
 * stands: after the most recently voided one, with the record it replaced as
 * the event's `before`, so a revert can itself be reverted.
 */
export async function restorationOf(
  tx: Prisma.TransactionClient,
  spec: RestorationSpec,
): Promise<Lineage> {
  const live = await liveDocumentOf(tx, spec.document, spec.lineageId);
  const replaced = live
    ? (
        await voidInTransaction(tx, {
          ...spec.rules(live),
          document: spec.document,
          id: live,
          reason: spec.reason,
          actorId: spec.actorId,
          terms: spec.terms,
        })
      ).before
    : null;
  const [predecessor] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM ${tableOf(spec.document)}
    WHERE "lineageId" = ${spec.lineageId}::uuid AND "voidedAt" IS NOT NULL
    ORDER BY "voidedAt" DESC
    LIMIT 1
  `;
  return {
    action: "REVERT",
    lineageId: spec.lineageId,
    correctsId: predecessor?.id ?? null,
    reason: requireChangeReason(spec.reason),
    replaced,
  };
}

/** The live record of a lineage, when one still stands. */
export async function liveDocumentOf(
  client: Prisma.TransactionClient,
  document: MoneyDocument,
  lineageId: string,
): Promise<string | null> {
  const [live] = await client.$queryRaw<{ id: string }[]>`
    SELECT id FROM ${tableOf(document)}
    WHERE "lineageId" = ${lineageId}::uuid AND "voidedAt" IS NULL
    LIMIT 1
  `;
  return live?.id ?? null;
}

/** The columns a successor carries: its lineage, and the record it follows. */
export function successorColumns(
  lineage: Lineage | undefined,
): { lineageId: string; correctsId: string | null } | Record<string, never> {
  return lineage ? { lineageId: lineage.lineageId, correctsId: lineage.correctsId } : {};
}

/**
 * Records the CORRECT or REVERT that brought a successor about, with the record
 * it replaced as `before` and the successor as the trail keeps it as `after`.
 * A first record leaves no event here.
 */
export async function recordSuccession(
  tx: Prisma.TransactionClient,
  document: MoneyDocument,
  id: string,
  actorId: string,
  lineage: Lineage | undefined,
): Promise<void> {
  if (!lineage) return;
  await recordAuditEvent(tx, {
    actorId,
    action: lineage.action,
    entityType: VOIDABLE[document].entityType,
    entityId: id,
    reason: lineage.reason,
    lineageId: lineage.lineageId,
    before: lineage.replaced,
    after: await documentSnapshot(tx, document, id),
  });
}

/** A money document as the trail keeps it, read the way a void reads it. */
export async function documentSnapshot(
  tx: Prisma.TransactionClient,
  document: MoneyDocument,
  id: string,
): Promise<Prisma.JsonObject> {
  const [row] = await tx.$queryRaw<{ doc: Prisma.JsonObject }[]>`
    SELECT to_jsonb(t) AS doc FROM ${tableOf(document)} t WHERE id = ${id}::uuid
  `;
  if (!row) throw notFound(VOIDABLE[document].missing);
  return snapshotFor(VOIDABLE[document].entityType, row.doc);
}

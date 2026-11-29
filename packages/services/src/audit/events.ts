import { currentFleetId, type Prisma } from "@mtm/database";
import type { AuditAction, Role } from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import { ADDRESS_MAX, bounded, USER_AGENT_MAX } from "../identity/bounded";
import { AUDITED_COLUMNS, type AuditEntityType } from "./columns";
import { currentAuditOrigin } from "./origin";

/**
 * Append-only history for everything the ledger does not already historise.
 *
 * Money is historised by `LedgerEntry`: a correction is a reversing entry, and
 * a money document's facts cannot move once written. A money *correction* still
 * leaves a human trail here (VOID / CORRECT / REVERT with a reason and a
 * lineage), while the ledger stays the truth of the amounts. Everything else
 * is mutated with UPDATE — the fleet, the people, the debts, the accounts, the
 * operating terms — and without this trail a past configuration cannot be
 * reconstructed. Credentials and sessions land here too: "who changed the
 * password, and when" is the same question asked of a different column.
 * Opening a screen, taking a file, signing out and being refused at the door
 * land here as well. The address and the device come from the request that
 * is serving the act; erasure may clear those two columns and no other.
 *
 * Callers only ever INSERT, inside the transaction that made the change, so
 * a change that rolls back leaves no event claiming it happened. The one
 * UPDATE the database accepts is that clearing.
 */

export interface AuditWrite {
  readonly fleetId?: string | null | undefined;
  readonly actorId?: string | null | undefined;
  /**
   * The role they held, when the caller holds it already. Otherwise the
   * database copies the actor's as it writes the row; null with no actor.
   */
  readonly actorRole?: Role | null;
  readonly action: AuditAction;
  readonly entityType: AuditEntityType;
  readonly entityId: string;
  /** Why the change was made. Required on UPDATE / VOID / CORRECT / REVERT. */
  readonly reason?: string | null;
  /** Groups void+successor money corrections, and UPDATEs of one fiche. */
  readonly lineageId?: string | null;
  readonly before?: Prisma.InputJsonValue | null;
  readonly after?: Prisma.InputJsonValue | null;
  /** Set when the caller knows them. Otherwise the request's, when there is one. */
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
}

/**
 * Why the application changed a row on its own, when no person typed a reason.
 *
 * Every UPDATE is explained, including the ones a writer makes as a consequence
 * of something else: the assignments an anonymisation closes, the operating
 * terms the migrate step healed back to the compiled ones (until 2026-09-27,
 * when the row became the source; the trail keeps those heals), the statuses
 * the migration to dated periods turned into periods (`becameDated`, written
 * by that migration's SQL), the stand-down a return to service voids because
 * the motorcycle rode on its first day (`rodeOnItsFirstDay`), and the
 * activity's first day a later migration derived from the books
 * (`activityStartDerived`). The trail keeps a token rather than copy — it is
 * read in either language — and the history panel words it from the catalogue
 * (`history.systemReason.*`).
 */
const SYSTEM_REASONS = [
  "driverAnonymized",
  "operatingTermsAligned",
  "paperRenewed",
  "becameDated",
  "rodeOnItsFirstDay",
  "activityStartDerived",
  "fleetProfileChanged",
  "paymentConfirmed",
  "paymentRejected",
  "paymentVoided",
  "paymentWithdrawn",
  "trialExtended",
  "fleetSuspended",
  "fleetReopened",
  "invitationRevoked",
  "invitationAccepted",
  "mfaRequired",
  "platformProfileChanged",
  /** Written before requireMfa; still read on the trail. */
  "passkeysRequired",
] as const;
export type SystemReason = (typeof SYSTEM_REASONS)[number];

const SYSTEM_REASON_PREFIX = "system:";

/** The stored form of a reason the application gives. */
export function systemReason(reason: SystemReason): string {
  return `${SYSTEM_REASON_PREFIX}${reason}`;
}

/** The application's reason a stored one names, or `null` for a typed one. */
export function systemReasonOf(stored: string | null): SystemReason | null {
  if (!stored?.startsWith(SYSTEM_REASON_PREFIX)) return null;
  const name = stored.slice(SYSTEM_REASON_PREFIX.length);
  return (SYSTEM_REASONS as readonly string[]).includes(name) ? (name as SystemReason) : null;
}

/**
 * Refuses a blank change comment.
 *
 * Master-data UPDATEs and money VOID / CORRECT / REVERT must say why. The
 * catalogue key is the same empty-field refusal the forms already show.
 */
export function requireChangeReason(reason: string | null | undefined): string {
  const trimmed = reason?.trim();
  if (!trimmed) {
    throw invalidInput("common.requiredField", "A reason is required for this change");
  }
  return trimmed;
}

/**
 * The caller's value when they named one — including null — otherwise the
 * request's. `??` would treat an explicit null as "use the request". Bounded
 * either way, as a connection's are: a caller's value is no shorter for
 * having been named.
 */
function originField(
  explicit: string | null | undefined,
  fromRequest: string | null | undefined,
  max: number,
): string | null {
  return bounded(explicit !== undefined ? explicit : fromRequest, max);
}

/** Persists one audit event. Safe to call inside an existing transaction. */
export async function recordAuditEvent(
  tx: Prisma.TransactionClient,
  event: AuditWrite,
): Promise<void> {
  const origin = await currentAuditOrigin();
  await tx.auditEvent.create({
    data: {
      actorId: event.actorId ?? null,
      // An omitted fleet takes the active one so `copy_actor_role` can find the
      // membership; an explicit null is a platform act with no fleet.
      fleetId: event.fleetId !== undefined ? event.fleetId : (currentFleetId() ?? null),
      // Null asks the database for the actor's (`copy_actor_role`), in the insert itself.
      actorRole: event.actorRole ?? null,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      reason: event.reason ?? null,
      lineageId: event.lineageId ?? null,
      ipAddress: originField(event.ipAddress, origin?.ipAddress, ADDRESS_MAX),
      userAgent: originField(event.userAgent, origin?.userAgent, USER_AGENT_MAX),
      // A side the event does not carry is left out: the column stays null.
      ...(event.before == null ? {} : { before: event.before }),
      ...(event.after == null ? {} : { after: event.after }),
    },
  });
}

/**
 * A row as the trail keeps it, decided column by column by `AUDITED_COLUMNS`.
 *
 * A recorded column is copied; a derived one leaves only whether it held
 * anything (`hadName`), because the trail outlives any erasure; an omitted one
 * is dropped. Every VOID, CORRECT and REVERT snapshot goes through here, so the
 * table is the rule rather than a description of it: a column added to a
 * model reaches the trail only once someone has decided how.
 *
 * Takes a row as Prisma reads it or as `to_jsonb` renders it: an instant
 * becomes its ISO string and a bigint its digits, the only two values JSON
 * cannot hold as they are.
 */
export function snapshotFor(
  entityType: AuditEntityType,
  row: Readonly<Record<string, unknown>>,
): Prisma.JsonObject {
  const snapshot: Prisma.JsonObject = {};
  for (const [column, disposition] of Object.entries(AUDITED_COLUMNS[entityType])) {
    if (!(column in row)) continue;
    const value = row[column];
    if (disposition === "recorded") snapshot[column] = jsonValue(value);
    else if (disposition === "derived") snapshot[derivedName(column)] = isPresent(value);
  }
  return snapshot;
}

/** `name` → `hadName`. */
function derivedName(column: string): string {
  return `had${column.charAt(0).toUpperCase()}${column.slice(1)}`;
}

function isPresent(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "";
}

function jsonValue(value: unknown): Prisma.JsonValue {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  return value as Prisma.JsonValue;
}

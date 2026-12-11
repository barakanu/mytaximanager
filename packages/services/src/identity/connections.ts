import { prisma, type Prisma } from "@mtm/database";
import { notFound } from "@mtm/domain/errors";
import type { Actor } from "../shared/actor";
import { assertActiveManager } from "./authorization";
import { ADDRESS_MAX, bounded, USER_AGENT_MAX } from "./bounded";

/**
 * Connection history: successful password sign-ins and unlocks.
 *
 * Distinct from live `sessions` (which come and go). Each row is a moment
 * someone gained access, with the role they held and the address the edge
 * vouched for. Openings, exports, sign-outs and refusals are `audit_events`.
 */

/** Newest first; enough to spot a stranger without drowning the page. */
const HISTORY_LIMIT = 50;

export type ConnectionKind = "SIGN_IN" | "UNLOCK";

export interface ConnectionEventView {
  readonly id: string;
  readonly kind: ConnectionKind;
  readonly occurredAt: Date;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

interface ConnectionInput {
  readonly userId: string;
  readonly kind: ConnectionKind;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
}

/** One connection as it will be written. */
export interface ConnectionRow {
  readonly userId: string;
  readonly kind: ConnectionKind;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/** A connection, ready to be written: address and device, bounded. */
export function describeConnection(input: ConnectionInput): ConnectionRow {
  return {
    userId: input.userId,
    kind: input.kind,
    ipAddress: bounded(input.ipAddress, ADDRESS_MAX),
    userAgent: bounded(input.userAgent, USER_AGENT_MAX),
  };
}

/**
 * Appends one connection, inside the transaction that opens the session it
 * describes: a session refused leaves no trace of a sign-in that did not
 * happen. Written by `openSession` when a kind is named — a password change
 * that merely refreshes a cookie is not a connection.
 */
export async function recordConnection(
  tx: Prisma.TransactionClient,
  connection: ConnectionRow,
): Promise<void> {
  await tx.connectionEvent.create({ data: connection });
}

/**
 * Recent connections for an account.
 *
 * Oneself always; a fleet manager may read any account. Partners see only
 * their own (the accounts page is managers-only).
 */
export async function listConnectionHistory(
  accountId: string,
  viewer: Actor,
): Promise<ConnectionEventView[]> {
  if (accountId !== viewer.id) await assertActiveManager(prisma, viewer);

  const account = await prisma.user.findUnique({
    where: { id: accountId },
    select: { id: true },
  });
  if (!account) throw notFound("settings.account");

  const rows = await prisma.connectionEvent.findMany({
    where: { userId: accountId },
    select: {
      id: true,
      kind: true,
      occurredAt: true,
      ipAddress: true,
      userAgent: true,
    },
    orderBy: { occurredAt: "desc" },
    take: HISTORY_LIMIT,
  });

  return rows.map((row) => ({
    ...row,
    kind: row.kind as ConnectionKind,
  }));
}

/**
 * Clears address and User-Agent on every row for an erased account.
 *
 * The moments stay — managers still see that someone connected — without
 * keeping identifiers erasure exists to remove. Called inside the erasure
 * transaction.
 */
export async function scrubConnectionHistory(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<number> {
  const { count } = await tx.connectionEvent.updateMany({
    where: { userId },
    data: {
      ipAddress: null,
      userAgent: null,
    },
  });
  return count;
}

import { prisma } from "@mtm/database";
import { conflict, notFound } from "@mtm/domain/errors";
import { recordAuditEvent, requireChangeReason } from "../audit/events";
import { asOperator } from "./operators";

/**
 * Who runs the platform, named and removed from the console.
 *
 * The application holds no write grant on `platform_operators`: an operator
 * names another through `platform_grant_operator` and removes one through
 * `platform_revoke_operator`, two definer functions that refuse any other
 * actor, an account that cannot sign in, and the removal of the last active
 * operator. The checks here come first, to answer with a sentence; the
 * database's are the ones that hold. The schema owner's tool
 * (`pnpm operator:grant`) still works, for the first one and for the day the
 * console cannot be reached.
 */

export interface PlatformOperatorEntry {
  readonly userId: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly isActive: boolean;
  readonly since: Date;
}

export async function operatorRoster(operatorId: string): Promise<PlatformOperatorEntry[]> {
  const rows = await asOperator(operatorId, (tx) =>
    tx.platformOperator.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        createdAt: true,
        user: { select: { id: true, name: true, username: true, email: true, isActive: true } },
      },
    }),
  );
  return rows.map(({ createdAt, user }) => ({
    userId: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    isActive: user.isActive,
    since: createdAt,
  }));
}

/** Names the account with this handle or address an operator. Naming one twice is once. */
export async function grantOperator(
  operatorId: string,
  identifier: string,
  reason: string,
): Promise<{ readonly userId: string; readonly alreadyOperator: boolean }> {
  const why = requireChangeReason(reason);
  const needle = identifier.trim().toLowerCase();
  const account = needle
    ? await prisma.user.findFirst({
        where: { OR: [{ username: needle }, { email: needle }] },
        select: { id: true, isActive: true, erasedAt: true },
      })
    : null;
  if (!account) throw notFound("settings.account");
  if (!account.isActive || account.erasedAt) {
    throw conflict("admin.operatorInactive", "Only an active account runs the platform");
  }
  const granted = await asOperator(operatorId, async (tx) => {
    const [row] = await tx.$queryRaw<{ granted: boolean }[]>`
      SELECT platform_grant_operator(${account.id}::uuid) AS granted`;
    if (!row?.granted) return false;
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "OPERATOR_GRANTED",
      entityType: "User",
      entityId: account.id,
      reason: why,
    });
    return true;
  });
  return { userId: account.id, alreadyOperator: !granted };
}

/** Removes an operator. The last active one stays. */
export async function revokeOperator(
  operatorId: string,
  userId: string,
  reason: string,
): Promise<void> {
  const why = requireChangeReason(reason);
  await asOperator(operatorId, async (tx) => {
    const others = await tx.platformOperator.count({
      where: { userId: { not: userId }, user: { isActive: true, erasedAt: null } },
    });
    if (others === 0) {
      throw conflict("admin.operatorLast", "The last active operator cannot be removed");
    }
    const [row] = await tx.$queryRaw<{ removed: boolean }[]>`
      SELECT platform_revoke_operator(${userId}::uuid) AS removed`;
    if (!row?.removed) throw notFound("settings.account");
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "OPERATOR_REVOKED",
      entityType: "User",
      entityId: userId,
      reason: why,
    });
  });
}

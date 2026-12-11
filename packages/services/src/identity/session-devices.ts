import { prisma } from "@mtm/database";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import { closeAccountChannels } from "./close-channels";

/**
 * A holder's open sessions on other devices, and the acts that close them.
 *
 * Kept beside `sessions.ts` so that file stays about opening and resolving a
 * cookie, not about listing every phone an account has signed in from.
 */

export interface DeviceSession {
  readonly id: string;
  readonly userAgent: string | null;
  readonly lastSeenAt: Date;
  readonly createdAt: Date;
}

/**
 * Signs a user out everywhere.
 *
 * Device markers and push subscriptions go with the sessions. A marker
 * deliberately outlives an ordinary sign-out — that is what makes the unlock
 * code worth having — so "everywhere" has to mean the markers too, or the one
 * control someone reaches for after losing a phone would leave the phone able
 * to get back in. A subscription outlives a sign-out in the same way, and it
 * is read against the account rather than a session: left standing, the lost
 * phone would go on showing the evening's reminders and the digest.
 */
export async function closeAllSessions(actor: Actor): Promise<void> {
  const userId = actor.id;
  await prisma.$transaction(async (tx) => {
    const closed = await closeAccountChannels(tx, userId);
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "SESSIONS_CLOSED",
      entityType: "User",
      entityId: userId,
      after: {
        sessionsClosed: closed.sessions,
        devicesForgotten: closed.devices,
        pushSubscriptionsRemoved: closed.subscriptions,
      },
    });
  });
}

/** One's own sessions still open, the most recently used first. */
export async function listDeviceSessions(
  actor: Actor,
  now: Date = new Date(),
): Promise<DeviceSession[]> {
  return prisma.session.findMany({
    where: { userId: actor.id, expiresAt: { gt: now } },
    select: { id: true, userAgent: true, lastSeenAt: true, createdAt: true },
    orderBy: { lastSeenAt: "desc" },
  });
}

/** Removes sessions whose device simply never came back. */
export async function purgeExpiredSessions(now: Date = new Date()): Promise<number> {
  // SECURITY DEFINER: platform purge runs with no actor and a cleared fleet GUC.
  const rows = await prisma.$queryRaw<{ purge_expired_sessions: number }[]>`
    SELECT purge_expired_sessions(${now}::timestamptz)
  `;
  return rows[0]?.purge_expired_sessions ?? 0;
}

/** Closes one of one's own sessions; another account's is left alone, silently. */
export async function revokeDeviceSession(actor: Actor, sessionId: string): Promise<void> {
  const userId = actor.id;
  await prisma.$transaction(async (tx) => {
    const session = await tx.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true, userAgent: true, createdAt: true },
    });
    if (!session) return;
    // Counted rather than assumed: a second sign-out sent at once, or "sign out
    // everywhere", may close the row first, and that one wrote the departure.
    const { count } = await tx.session.deleteMany({ where: { id: session.id } });
    if (count === 0) return;
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "SESSION_REVOKED",
      entityType: "User",
      entityId: userId,
      before: {
        sessionId: session.id,
        // Which session was revoked, not what the browser called itself: a
        // User-Agent is personal data, and erasure can reach `sessions` but
        // never this trail.
        hadUserAgent: session.userAgent !== null,
        openedAt: session.createdAt.toISOString(),
      },
    });
  });
}

import { prisma } from "@mtm/database";
import { notFound } from "@mtm/domain/errors";
import { recordAuditEvent, snapshotFor } from "../audit/events";
import type { Actor } from "../shared/actor";

/**
 * What an account has chosen: the language it reads, and what it receives.
 *
 * Only the weekly digest can be turned off for now: the evening reminders go
 * to the managers who act on them, on the devices they switched notifications
 * on for.
 */

export interface DigestPreference {
  /** The weekly digest is sent to this account. */
  readonly weeklyDigest: boolean;
  /** There is an address to send it to. Without one, the preference is moot. */
  readonly hasEmail: boolean;
}

export async function digestPreference(actor: Actor): Promise<DigestPreference> {
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { weeklyDigest: true, email: true },
  });
  if (!user) throw notFound("settings.account");
  return { weeklyDigest: user.weeklyDigest, hasEmail: Boolean(user.email) };
}

/** Turns the weekly digest on or off for one's own account, with a trace of the change. */
export async function setWeeklyDigest(actor: Actor, enabled: boolean): Promise<void> {
  const userId = actor.id;
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({
      where: { id: userId },
      select: { weeklyDigest: true },
    });
    if (!before) throw notFound("settings.account");
    if (before.weeklyDigest === enabled) return;
    await tx.user.update({ where: { id: userId }, data: { weeklyDigest: enabled } });
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "UPDATE",
      entityType: "User",
      entityId: userId,
      before: snapshotFor("User", { weeklyDigest: before.weeklyDigest }),
      after: snapshotFor("User", { weeklyDigest: enabled }),
    });
  });
}

/** The language one's own account reads the application, its mail and its pushes in. */
export async function setLocalePreference(actor: Actor, locale: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id: actor.id }, select: { locale: true } });
    if (!before || before.locale === locale) return;
    await tx.user.update({ where: { id: actor.id }, data: { locale } });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "UPDATE",
      entityType: "User",
      entityId: actor.id,
      before: snapshotFor("User", { locale: before.locale }),
      after: snapshotFor("User", { locale }),
    });
  });
}

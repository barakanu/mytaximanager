import { prisma } from "@mtm/database";
import { dateToBusinessDay } from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import type { Actor } from "../shared/actor";
import { assertActiveManager } from "./authorization";

/**
 * One person's data, as a portable copy (Art. 15 / 20).
 *
 * Not the fleet's books — those are the CSV exports — but what this application
 * holds about a single account or driver: identifiers, contact channels,
 * sessions and devices, and the records attributed to them.
 */

export type PersonalSubjectKind = "user" | "driver";

export interface PersonalDataExport {
  readonly fileName: string;
  readonly content: string;
}

/**
 * Art. 15 / 20 package for one person — not the fleet books.
 *
 * One's own account, always; any account or driver seated in this fleet, for
 * an active fleet manager. A manager who only holds another fleet's user id
 * must not read that person's sessions and contact channels — users sit
 * outside fleet RLS, so the seat is checked here. Drivers are already hidden
 * by `app.fleet_id`. Ledger amounts stay; they are the operation's records.
 */
export async function exportPersonalData(
  kind: PersonalSubjectKind,
  id: string,
  actor: Actor,
  now: Date = new Date(),
): Promise<PersonalDataExport> {
  const ownAccount = kind === "user" && id === actor.id;
  if (!ownAccount) await assertActiveManager(prisma, actor);
  if (kind === "user") {
    if (!ownAccount) await assertUserSeatedInFleet(id, actor.fleetId);
    return exportUserPersonalData(id, now);
  }
  return exportDriverPersonalData(id, now);
}

/**
 * The target must sit (or have sat) in the actor's fleet. Absence and a seat
 * elsewhere both answer as missing — do not tell a manager which foreign ids
 * exist.
 */
async function assertUserSeatedInFleet(userId: string, fleetId: string): Promise<void> {
  const seat = await prisma.membership.findFirst({
    where: { userId, fleetId },
    select: { id: true },
  });
  if (!seat) throw notFound("settings.account");
}

async function exportUserPersonalData(id: string, now: Date): Promise<PersonalDataExport> {
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      email: true,
      emailVerifiedAt: true,
      name: true,
      memberships: {
        where: { isActive: true },
        select: { fleetId: true, role: true },
        orderBy: { createdAt: "asc" },
      },
      locale: true,
      isActive: true,
      erasedAt: true,
      createdAt: true,
      updatedAt: true,
      sessions: {
        select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, userAgent: true },
      },
      connectionEvents: {
        select: {
          id: true,
          kind: true,
          occurredAt: true,
          ipAddress: true,
          userAgent: true,
        },
        // Every one: a copy of one's data with its oldest part cut off in
        // silence is not the copy the person asked for.
        orderBy: { occurredAt: "desc" },
      },
      trustedDevices: { select: { label: true, createdAt: true, lastUsedAt: true } },
      pushSubscriptions: { select: { endpoint: true, createdAt: true } },
      contributions: {
        select: {
          id: true,
          date: true,
          amount: true,
          reference: true,
          voidedAt: true,
        },
        orderBy: { date: "asc" },
      },
      payoutsReceived: {
        select: {
          id: true,
          date: true,
          amount: true,
          reference: true,
          voidedAt: true,
        },
        orderBy: { date: "asc" },
      },
    },
  });
  if (!user) throw notFound("settings.account");

  const payload = {
    subject: "user" as const,
    exportedAt: now.toISOString(),
    account: {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      memberships: user.memberships.map((row) => ({
        fleetId: row.fleetId,
        role: row.role,
      })),
      locale: user.locale,
      isActive: user.isActive,
      erasedAt: user.erasedAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    },
    sessions: user.sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      userAgent: session.userAgent,
    })),
    connections: user.connectionEvents.map((event) => ({
      id: event.id,
      kind: event.kind,
      occurredAt: event.occurredAt.toISOString(),
      ipAddress: event.ipAddress,
      userAgent: event.userAgent,
    })),
    trustedDevices: user.trustedDevices.map((device) => ({
      label: device.label,
      createdAt: device.createdAt.toISOString(),
      lastUsedAt: device.lastUsedAt.toISOString(),
    })),
    pushSubscriptions: user.pushSubscriptions.map((subscription) => ({
      endpoint: subscription.endpoint,
      createdAt: subscription.createdAt.toISOString(),
    })),
    contributions: user.contributions.map((contribution) => ({
      id: contribution.id,
      date: dateToBusinessDay(contribution.date),
      amount: contribution.amount,
      reference: contribution.reference,
      voided: Boolean(contribution.voidedAt),
    })),
    payouts: user.payoutsReceived.map((payout) => ({
      id: payout.id,
      date: dateToBusinessDay(payout.date),
      amount: payout.amount,
      reference: payout.reference,
      voided: Boolean(payout.voidedAt),
    })),
  };

  return {
    fileName: `mytaximanager-personal-user-${id}.json`,
    content: `${JSON.stringify(payload, null, 2)}\n`,
  };
}

async function exportDriverPersonalData(id: string, now: Date): Promise<PersonalDataExport> {
  const driver = await prisma.driver.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      phone: true,
      notes: true,
      status: true,
      joinedOn: true,
      leftOn: true,
      anonymizedAt: true,
      createdAt: true,
      updatedAt: true,
      assignments: {
        select: {
          id: true,
          startsOn: true,
          endsOn: true,
          motorcycle: { select: { number: true, plate: true } },
        },
        orderBy: { startsOn: "asc" },
      },
      attachments: {
        select: { id: true, contentType: true, sizeBytes: true, capturedOn: true, createdAt: true },
      },
      papers: {
        select: {
          id: true,
          kind: true,
          label: true,
          issuedOn: true,
          expiresOn: true,
          reference: true,
          notes: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!driver) throw notFound("driver.one");

  const payload = {
    subject: "driver" as const,
    exportedAt: now.toISOString(),
    driver: {
      id: driver.id,
      name: driver.name,
      phone: driver.phone,
      notes: driver.notes,
      status: driver.status,
      joinedOn: dateToBusinessDay(driver.joinedOn),
      leftOn: driver.leftOn ? dateToBusinessDay(driver.leftOn) : null,
      anonymizedAt: driver.anonymizedAt?.toISOString() ?? null,
      createdAt: driver.createdAt.toISOString(),
      updatedAt: driver.updatedAt.toISOString(),
    },
    assignments: driver.assignments.map((assignment) => ({
      id: assignment.id,
      motorcycleNumber: assignment.motorcycle.number,
      motorcyclePlate: assignment.motorcycle.plate,
      startsOn: dateToBusinessDay(assignment.startsOn),
      endsOn: assignment.endsOn ? dateToBusinessDay(assignment.endsOn) : null,
    })),
    papers: driver.papers.map((paper) => ({
      id: paper.id,
      kind: paper.kind,
      label: paper.label,
      issuedOn: paper.issuedOn ? dateToBusinessDay(paper.issuedOn) : null,
      expiresOn: paper.expiresOn ? dateToBusinessDay(paper.expiresOn) : null,
      reference: paper.reference,
      notes: paper.notes,
    })),
    attachments: driver.attachments.map((attachment) => ({
      id: attachment.id,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes,
      capturedOn: dateToBusinessDay(attachment.capturedOn),
      createdAt: attachment.createdAt.toISOString(),
    })),
  };

  return {
    fileName: `mytaximanager-personal-driver-${id}.json`,
    content: `${JSON.stringify(payload, null, 2)}\n`,
  };
}

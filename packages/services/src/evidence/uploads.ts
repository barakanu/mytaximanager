import { enterFleet, prisma } from "@mtm/database";
import { type BusinessDay, todayIn } from "@mtm/domain";
import { refusedInput, tooManyRequests } from "@mtm/domain/errors";
import { judgeAttachment } from "@mtm/domain/attachments";
import { type UploadTicket, createUploadTicket } from "@mtm/platform/storage";
import type { Actor } from "../shared/actor";
import { operatingTerms } from "../shared/terms";
import { deleteQueuedObjects, queueObjectDeletions } from "./object-deletions";

/**
 * Photographs and documents attached to a record.
 *
 * The upload happens in two steps, and the order matters. The browser first
 * asks for permission to upload and receives a short-lived signed URL; it sends
 * the file straight to storage; only then is the attachment recorded. Recording
 * first would leave rows pointing at objects that never arrived — a broken
 * promise sitting next to a figure someone is about to trust.
 *
 * The confirmation step re-reads the object from storage rather than believing
 * what the browser said, so what is recorded is what is there — and records a
 * copy the uploader cannot touch, whose first bytes are the type it was
 * authorised as (`confirmUpload`, in `confirmation.ts`).
 */

/**
 * Most upload tickets one person may hold unconfirmed at once.
 *
 * The device uploads one photograph at a time — ticket, bytes, confirmation —
 * so a legitimate queue never holds more than a few. Each ticket is fifteen
 * megabytes of storage the account may fill before anything is recorded.
 */
export const MAX_OUTSTANDING_UPLOADS = 10;

/**
 * Most uploads one person may start in a day, confirmed or not.
 *
 * Far above a day of receipts, far below a way to fill the bucket: without it,
 * a session could ask for tickets in a loop and spend them on noise the daily
 * purge only removes the next night.
 */
export const MAX_DAILY_UPLOADS = 200;

const DAY_MS = 24 * 3600 * 1000;

/**
 * Step one: authorise an upload and hand back where to send the bytes.
 *
 * Any account may ask, a partner included: a ticket names no record, and until
 * an object is bound to one it documents nothing — the confirmation decides
 * who may attach what. The caps bound what a ticket costs: fifteen megabytes a
 * ticket, ten outstanding, two hundred started in the last twenty-four hours
 * before `now`, the instant the caller read for the request.
 */
export async function requestUpload(
  input: { contentType: string; sizeBytes: number; day?: BusinessDay | undefined },
  actor: Actor,
  now: Date,
): Promise<UploadTicket> {
  enterFleet(actor.fleetId);
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const [outstanding, ticketsToday, attachmentsToday] = await Promise.all([
    prisma.uploadTicket.count({
      where: { createdById: actor.id, expiresAt: { gt: now } },
    }),
    prisma.uploadTicket.count({
      where: { createdById: actor.id, createdAt: { gt: dayAgo } },
    }),
    prisma.attachment.count({
      where: { uploadedById: actor.id, createdAt: { gt: dayAgo } },
    }),
  ]);
  if (
    outstanding >= MAX_OUTSTANDING_UPLOADS ||
    ticketsToday + attachmentsToday >= MAX_DAILY_UPLOADS
  ) {
    // 429, not 409: the photograph is fine and the device keeps it for later
    // (`@/lib/offline/attachments` waits on a 429 and drops on a refusal).
    throw tooManyRequests("attachment.tooManyUploads", "Too many uploads started by this account");
  }

  const verdict = judgeAttachment(input.contentType, input.sizeBytes);
  if (!verdict.accepted) throw refusedInput(verdict.refusal);
  const ticket = await createUploadTicket({
    contentType: verdict.contentType,
    sizeBytes: input.sizeBytes,
    day: input.day ?? todayIn(await operatingTerms(), now),
    fleetId: actor.fleetId,
  });
  await prisma.uploadTicket.create({
    data: {
      objectKey: ticket.key,
      fleetId: actor.fleetId,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      expiresAt: new Date(now.getTime() + ticket.expiresInSeconds * 1000),
      createdById: actor.id,
    },
  });
  return ticket;
}

/**
 * Drops tickets nobody confirmed, and the bytes they authorised.
 *
 * Confirmation refuses a key with no live ticket, so an object left behind by
 * an abandoned upload can never be attached to anything again: deleting the
 * row alone would leave it paid for and unreachable forever. Each ticket is
 * exchanged for a queued deletion in one transaction, so an object whose
 * delete fails now is retried later rather than forgotten.
 *
 * `DELETE … RETURNING` rather than read-then-delete: only the tickets this
 * statement actually removed are queued, never one a confirmation consumed in
 * between.
 */
export async function purgeExpiredUploadTickets(now: Date = new Date()): Promise<number> {
  const keys = await prisma.$transaction(async (tx) => {
    const removed = await tx.$queryRaw<{ objectKey: string }[]>`
      DELETE FROM upload_tickets WHERE "expiresAt" <= ${now} RETURNING "objectKey"
    `;
    await queueObjectDeletions(
      tx,
      removed.map((row) => ({ objectKey: row.objectKey, reason: "UPLOAD_EXPIRED" as const })),
    );
    return removed.map((row) => row.objectKey);
  });
  await deleteQueuedObjects(keys);
  return keys.length;
}

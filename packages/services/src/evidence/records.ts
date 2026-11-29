import { type Prisma, prisma } from "@mtm/database";
import { conflict, notFound } from "@mtm/domain/errors";
import { createDownloadUrl } from "@mtm/platform/storage";
import { refuseUnauthorised } from "../audit/authorization-denied";
import { recordPageView } from "../audit/access";
import { recordAuditEvent, snapshotFor } from "../audit/events";
import type { Actor } from "../shared/actor";
import { canReadAttachmentsOf, canRemoveAttachment, canViewAttachment } from "./access";
import { deleteQueuedObjects, queueObjectDeletions } from "./object-deletions";
import { type AttachmentSubject, type SubjectRow, subjectFilter } from "./subject";

/**
 * The documents recorded behind a record: what a screen shows of them, who
 * reads them, and how they are withdrawn — one at a time, or all of a
 * record's at once inside the transaction that erases a driver.
 */

/** What a screen needs to show and open a document, and nothing more. */
export const ATTACHMENT_SUMMARY = {
  select: { id: true, fileName: true, contentType: true, sizeBytes: true },
  orderBy: { createdAt: "asc" },
} as const;

export interface AttachmentSummary {
  readonly id: string;
  readonly fileName: string | null;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface AttachmentRecord {
  readonly id: string;
  readonly bucket: string;
  readonly objectKey: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly capturedOn: Date;
  readonly fileName: string | null;
  readonly caption: string | null;
  readonly createdAt: Date;
}

/**
 * Removes every attachment documenting one record, inside the caller's
 * transaction, and queues their objects for deletion there too.
 *
 * Returns the queued keys. The caller hands them to `deleteQueuedObjects`
 * once its transaction has committed — never before, or an object could be
 * gone while the row that points at it is rolled back.
 */
export async function removeAttachmentsInTransaction(
  tx: Prisma.TransactionClient,
  subject: AttachmentSubject,
  actorId?: string | null,
): Promise<string[]> {
  const where = subjectFilter(subject);
  if (!where) return [];
  const doomed = await tx.attachment.findMany({ where, orderBy: { createdAt: "asc" } });
  for (const attachment of doomed) {
    await tx.attachment.delete({ where: { id: attachment.id } });
    await recordAuditEvent(tx, {
      actorId,
      action: "DELETE",
      entityType: "Attachment",
      entityId: attachment.id,
      before: snapshotFor("Attachment", attachment),
    });
  }
  await queueObjectDeletions(
    tx,
    doomed.map((attachment) => ({
      objectKey: attachment.objectKey,
      bucket: attachment.bucket,
      reason: "ATTACHMENT_REMOVED" as const,
    })),
  );
  return doomed.map((attachment) => attachment.objectKey);
}

/**
 * Lists the first `limit` attachments of a subject the actor is allowed to
 * see, oldest first, as a screen shows them (`ATTACHMENT_SUMMARY`): never the
 * object's key, its bucket or its upload key — where a file lives in the
 * store is the services' business, and each file is opened through a signed
 * address minted for the one reader (`viewUrl`).
 *
 * Refuses the whole list when the subject itself is off-limits — never a
 * partial leak of another person's documents.
 */
export async function listAttachmentsFor(
  subject: AttachmentSubject,
  actor: Actor,
  limit: number,
): Promise<AttachmentSummary[]> {
  if (!(await canReadAttachmentsOf(subject, actor))) {
    await refuseUnauthorised(actor, "attachment-read");
  }
  const where = subjectFilter(subject);
  if (!where) return [];
  return prisma.attachment.findMany({ where, ...ATTACHMENT_SUMMARY, take: limit });
}

/** A short-lived link for viewing one attachment the actor may see. */
export async function viewUrl(attachmentId: string, actor: Actor): Promise<string> {
  if (!(await canViewAttachment(attachmentId, actor))) {
    await refuseUnauthorised(actor, "attachment-view");
  }

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    select: { objectKey: true, contentType: true },
  });
  if (!attachment) throw notFound("attachment.one");
  await recordPageView(actor, `/attachments/${attachmentId}`);
  // Served as the type it was accepted as, never as whatever the store says.
  return createDownloadUrl(attachment.objectKey, attachment.contentType);
}

/**
 * Whether the record an attachment documents is frozen: voided, or dated in a
 * closed period. Its documents then stay, as the figures they stand behind do.
 * The same rule as the database's `attachments_outlast_frozen_records`, asked
 * first so the refusal has words; the trigger is what holds it.
 */
async function documentsAFrozenRecord(
  tx: Prisma.TransactionClient,
  attachment: Pick<SubjectRow, "revenueId" | "expenseId" | "contributionId" | "logEntryId">,
): Promise<boolean> {
  let subject: { day: Date; voidedAt: Date | null } | null = null;
  if (attachment.revenueId) {
    const row = await tx.revenue.findUnique({
      where: { id: attachment.revenueId },
      select: { date: true, voidedAt: true },
    });
    subject = row && { day: row.date, voidedAt: row.voidedAt };
  } else if (attachment.expenseId) {
    const row = await tx.expense.findUnique({
      where: { id: attachment.expenseId },
      select: { date: true, voidedAt: true },
    });
    subject = row && { day: row.date, voidedAt: row.voidedAt };
  } else if (attachment.contributionId) {
    const row = await tx.contribution.findUnique({
      where: { id: attachment.contributionId },
      select: { date: true, voidedAt: true },
    });
    subject = row && { day: row.date, voidedAt: row.voidedAt };
  } else if (attachment.logEntryId) {
    const row = await tx.logEntry.findUnique({
      where: { id: attachment.logEntryId },
      select: { day: true },
    });
    subject = row && { day: row.day, voidedAt: null };
  }
  if (!subject) return false;
  if (subject.voidedAt) return true;

  const closing = await tx.periodClosing.findFirst({
    orderBy: { closedThrough: "desc" },
    select: { closedThrough: true },
  });
  return closing !== null && subject.day.getTime() <= closing.closedThrough.getTime();
}

/**
 * Removes an attachment and the object behind it, for whoever may withdraw it.
 *
 * The row goes first: a row pointing at nothing shows a reader a broken image
 * and makes them doubt the figure beside it. The object's deletion is queued in
 * the same transaction, so it is retried until it happens rather than left as
 * an orphan nobody knows about.
 */
export async function removeAttachment(attachmentId: string, actor: Actor): Promise<void> {
  if (!(await canRemoveAttachment(attachmentId, actor))) {
    await refuseUnauthorised(actor, "attachment-remove");
  }
  const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (!attachment) throw notFound("attachment.one");

  await prisma.$transaction(async (tx) => {
    if (await documentsAFrozenRecord(tx, attachment)) {
      throw conflict(
        "attachment.keptWithRecord",
        "The record is voided or in a closed period; its documents stay",
      );
    }
    await tx.attachment.delete({ where: { id: attachmentId } });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "DELETE",
      entityType: "Attachment",
      entityId: attachmentId,
      before: snapshotFor("Attachment", attachment),
    });
    await queueObjectDeletions(tx, [
      { objectKey: attachment.objectKey, bucket: attachment.bucket, reason: "ATTACHMENT_REMOVED" },
    ]);
  });
  await deleteQueuedObjects([attachment.objectKey]);
}

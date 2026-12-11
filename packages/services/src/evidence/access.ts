import { prisma } from "@mtm/database";
import { isFleetManager } from "@mtm/domain";
import type { Actor } from "../shared/actor";
import type { AttachmentSubject } from "./subject";

/**
 * Who may add, read and withdraw the documents behind a record.
 *
 * Asked by the entry points themselves — a confirmation, a list, a link, a
 * removal — never by their callers, so an entry point reached from anywhere
 * refuses the wrong person on its own.
 */

/**
 * May this person document that record?
 *
 * The manager may document anything: they run the fleet on the ground and every
 * receipt passes through their hands. A partner may document their own
 * contribution and nothing else — the transfer receipt is their document, and
 * being unable to attach it would leave the one record they are allowed to
 * create as the only one with nothing behind it.
 */
export async function canAttachTo(subject: AttachmentSubject, actor: Actor): Promise<boolean> {
  if (isFleetManager(actor.role)) return true;
  if (!subject.contributionId) return false;

  const contribution = await prisma.contribution.findUnique({
    where: { id: subject.contributionId },
    select: { partnerId: true },
  });
  return contribution?.partnerId === actor.id;
}

/**
 * May this person read the documents behind that record?
 *
 * Partners read everything the books are made of — they put the money in, and a
 * figure they cannot check is a figure they have to take on trust — so the
 * receipt behind an expense, a day's takings, a motorcycle's papers or any
 * contribution is theirs to see. A driver's documents are not books but a
 * person's licence and identity papers, and stay with the manager who holds
 * them. The photographs behind a logbook note — an accident report, a repair
 * receipt — are the fleet's account of a day, and a partner reads the
 * logbook as they read the journal.
 */
export async function canReadAttachmentsOf(
  subject: AttachmentSubject,
  actor: Actor,
): Promise<boolean> {
  if (isFleetManager(actor.role)) return true;
  return !subject.driverId;
}

/**
 * May this person open that attachment?
 *
 * The same rule as reading its record's documents, decided from the stored row
 * rather than from anything the request claims: minting a download URL by UUID
 * alone was an IDOR that reached licence photographs.
 */
export async function canViewAttachment(attachmentId: string, actor: Actor): Promise<boolean> {
  if (isFleetManager(actor.role)) return true;

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    select: { driverId: true },
  });
  if (!attachment) return false;
  return canReadAttachmentsOf(attachment.driverId ? { driverId: attachment.driverId } : {}, actor);
}

/**
 * May this person withdraw that attachment?
 *
 * Narrower than reading: withdrawing evidence is the privilege of whoever may
 * add it — the manager, or a partner on their own contribution.
 */
export async function canRemoveAttachment(attachmentId: string, actor: Actor): Promise<boolean> {
  if (isFleetManager(actor.role)) return true;

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    select: { contributionId: true },
  });
  if (!attachment?.contributionId) return false;
  return canAttachTo({ contributionId: attachment.contributionId }, actor);
}

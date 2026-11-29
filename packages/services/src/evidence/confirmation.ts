import { isUniqueViolation, prisma } from "@mtm/database";
import { type BusinessDay, businessDayToDate, todayIn } from "@mtm/domain";
import {
  conflict,
  errorName,
  invalidInput,
  mutationReused,
  notFound,
  refusedInput,
} from "@mtm/domain/errors";
import { refuseUnauthorised } from "../audit/authorization-denied";
import {
  STORAGE_UNREACHABLE_KEY,
  UPLOAD_INCOMPLETE_KEY,
  UPLOAD_KEY_UNRECOGNISED_KEY,
} from "@mtm/domain/sync";
import { SIGNATURE_BYTES, judgeAttachment, startsLike } from "@mtm/domain/attachments";
import { log } from "@mtm/platform/observability";
import {
  configuredBucket,
  dayFromObjectKey,
  inspectObject,
  isMintedObjectKey,
  readObjectStart,
} from "@mtm/platform/storage";
import { missingRecord } from "../fleet/references";
import type { Actor } from "../shared/actor";
import { operatingTerms } from "../shared/terms";
import { canAttachTo } from "./access";
import { deleteQueuedObjects, queueObjectDeletions } from "./object-deletions";
import { type Inspected, secureCopy } from "./copy";
import type { AttachmentRecord } from "./records";
import { type AttachmentSubject, type SubjectRow, countSubjects, subjectColumns } from "./subject";

/**
 * The second step of an upload: the bytes the browser sent under a ticket
 * become a document of one record — inspected where they landed, copied out
 * of the uploader's reach (a photograph without its metadata), verified, and
 * recorded, or thrown away.
 */

/** The columns a replayed confirmation is compared on: the upload, and the subject. */
interface RecordedConfirmation extends SubjectRow {
  readonly objectKey: string;
  readonly uploadKey: string | null;
  readonly uploadedById: string | null;
}

/**
 * A confirmation replayed under a mutation id already recorded.
 *
 * The same request answers with the row it recorded. A different one — another
 * upload, another record, another person — is refused rather than handed the
 * row: an id is not a way to read an attachment somebody else confirmed.
 */
function assertSameConfirmation(
  seen: RecordedConfirmation,
  input: { objectKey: string; subject: AttachmentSubject; uploadedById: string },
): void {
  const subject = subjectColumns(input.subject);
  // Walked rather than listed: `subjectColumns` answers with every column,
  // so a sixth kind of subject is compared here the day it is declared.
  const sameSubject = (Object.keys(subject) as (keyof SubjectRow)[]).every(
    (column) => seen[column] === subject[column],
  );
  const same =
    seen.uploadedById === input.uploadedById &&
    (seen.uploadKey ?? seen.objectKey) === input.objectKey &&
    sameSubject;
  if (!same) throw mutationReused();
}

/** Queues objects nothing will reference, and tries to delete them now. */
async function queueAndDelete(
  objectKeys: readonly string[],
  reason: "UPLOAD_REJECTED" | "UPLOAD_CONSUMED",
): Promise<void> {
  await prisma.$transaction((tx) =>
    queueObjectDeletions(
      tx,
      objectKeys.map((objectKey) => ({ objectKey, reason })),
    ),
  );
  await deleteQueuedObjects(objectKeys);
}

/**
 * Throws away an upload that will not be recorded, and any copy made of it.
 *
 * The ticket goes with it, in the transaction that queues the deletions: an
 * upload refused for what it is will be refused again, and a store that is down
 * now cannot keep the object for ever.
 */
async function discardUpload(uploadKey: string, copyKey: string | null): Promise<void> {
  const keys = copyKey ? [uploadKey, copyKey] : [uploadKey];
  await prisma.$transaction(async (tx) => {
    await tx.uploadTicket.deleteMany({ where: { objectKey: uploadKey } });
    await queueObjectDeletions(
      tx,
      keys.map((objectKey) => ({ objectKey, reason: "UPLOAD_REJECTED" as const })),
    );
  });
  await deleteQueuedObjects(keys);
}

/**
 * Step two: confirm the object arrived, then record it.
 *
 * In order:
 *
 * 1. The object is inspected where the browser put it. Its type must be the
 *    one the ticket was issued for — the upload URL signs it, so anything else
 *    is a store not honouring that signature — and its size within the limit.
 * 2. It is copied to a fresh key, only if it is still the version inspected.
 *    The upload URL stays valid for a quarter of an hour, and an attachment
 *    pointing at that key could have its bytes replaced after this check; the
 *    copy's key was never in anybody's URL. A photograph is read and written
 *    back rather than copied in the store, without what it says besides its
 *    picture — where it was taken, on what — whatever the phone did first.
 * 3. The copy's first bytes must be the declared type's signature: a JPEG
 *    ticket spent on an HTML page of the same length is refused here, and both
 *    objects are deleted.
 * 4. The row records the copy, the ticket is consumed, and the upload key is
 *    queued for deletion — in one transaction.
 */
export async function confirmUpload(
  request: ConfirmationRequest,
  actor: Actor,
  now: Date,
): Promise<{ attachment: AttachmentRecord; alreadyRecorded: boolean }> {
  // Decided here rather than at the ticket: a ticket names no record, and
  // until an object is bound to one it documents nothing.
  if (!(await canAttachTo(request.subject, actor))) {
    await refuseUnauthorised(actor, "attachment-confirm");
  }
  const input = { ...request, uploadedById: actor.id };

  const seen = await prisma.attachment.findUnique({
    where: { clientMutationId: input.clientMutationId },
  });
  if (seen) {
    assertSameConfirmation(seen, input);
    return { attachment: seen, alreadyRecorded: true };
  }

  await assertSubjectTakesADocument(input.subject);
  const ticket = await liveTicket(input.objectKey, actor, now);
  const stored = await inspect(input.objectKey, ticket.contentType);

  const day =
    dayFromObjectKey(input.objectKey) ?? input.day ?? todayIn(await operatingTerms(), now);
  const copy = await secureCopy(input.objectKey, stored, day, actor.fleetId);
  if (!copy) {
    await discardUpload(input.objectKey, null);
    throw contentMismatch();
  }
  await verify(input.objectKey, copy.key, ticket.contentType);
  return record(input, {
    key: copy.key,
    day,
    contentType: ticket.contentType,
    stored: { ...stored, sizeBytes: copy.sizeBytes },
  });
}

/** A confirmation as the device sends it: the upload, the record it documents. */
interface ConfirmationRequest {
  readonly clientMutationId: string;
  readonly objectKey: string;
  /** Operating day the file documents; defaults to the day `now` falls on. */
  readonly day?: BusinessDay | undefined;
  readonly subject: AttachmentSubject;
  readonly caption?: string | null | undefined;
}

type Confirmation = ConfirmationRequest & { readonly uploadedById: string };

/**
 * Refuses, before anything is copied, a subject that cannot take a document.
 *
 * A photograph kept on a phone can outlive its record, and a foreign key
 * failing at the insert answers 500, which the device reads as "try again
 * later" — for ever, re-uploading each time its ticket lapses. Not found is a
 * verdict it shows and lets go of.
 */
async function assertSubjectTakesADocument(subject: AttachmentSubject): Promise<void> {
  if (countSubjects(subject) !== 1) {
    throw invalidInput("attachment.oneSubject", "An attachment must document exactly one record");
  }
  const missing = await missingRecord(prisma, subject);
  if (missing) throw notFound(missing);
  // A licence photograph attached after the erasure would bring back what it
  // took away. The database refuses it too.
  if (subject.driverId) {
    const driver = await prisma.driver.findUnique({
      where: { id: subject.driverId },
      select: { anonymizedAt: true },
    });
    if (driver?.anonymizedAt) {
      throw conflict("attachment.driverErased", "This driver's personal data was erased");
    }
  }
}

/** The unexpired ticket this account was given for the key, or the refusal. */
async function liveTicket(objectKey: string, actor: Actor, now: Date) {
  if (!isMintedObjectKey(objectKey)) {
    throw invalidInput(
      UPLOAD_KEY_UNRECOGNISED_KEY,
      "Object key is not one this application minted",
    );
  }
  const ticket = await prisma.uploadTicket.findUnique({ where: { objectKey } });
  if (!ticket || ticket.expiresAt.getTime() <= now.getTime()) {
    throw conflict(UPLOAD_INCOMPLETE_KEY, "No authorised upload matches this key");
  }
  if (ticket.createdById && ticket.createdById !== actor.id) {
    await refuseUnauthorised(actor, "upload-ticket");
  }
  return ticket;
}

/**
 * Step one: the object where the browser put it. Its type must be the one the
 * ticket was issued for and its size within the limit; an object this
 * application does not accept does not get to stay in the bucket either.
 *
 * Trust the store, not the browser: an upload can be abandoned halfway, and a
 * row claiming three megabytes that are not there helps nobody.
 */
async function inspect(objectKey: string, ticketType: string): Promise<Inspected> {
  let stored;
  try {
    stored = await inspectObject(objectKey);
  } catch (error) {
    // The store's own answer, before it is turned into the one sentence the
    // phone understands. `inspectObject` already reads a missing object as
    // null, so anything thrown here is the infrastructure — an expired
    // credential, a bucket that moved, a client that broke — and the phone
    // reads `attachment.storageUnreachable` as "retry", for ever. Without this
    // line nothing on the server would say why.
    log("error", "attachment.inspect.failed", { key: objectKey, error: errorName(error) });
    throw conflict(STORAGE_UNREACHABLE_KEY, "Object storage did not answer");
  }
  if (!stored) {
    throw conflict(UPLOAD_INCOMPLETE_KEY, "The file never reached storage");
  }

  const verdict = judgeAttachment(stored.contentType, stored.sizeBytes);
  if (!verdict.accepted || verdict.contentType !== ticketType) {
    await discardUpload(objectKey, null);
    throw verdict.accepted
      ? invalidInput(
          "attachment.unsupportedType",
          "The stored type is not the one the upload was authorised for",
        )
      : refusedInput(verdict.refusal);
  }
  return { contentType: verdict.contentType, sizeBytes: stored.sizeBytes, etag: stored.etag };
}

function contentMismatch() {
  return invalidInput(
    "attachment.contentMismatch",
    "The file's contents are not the type it was uploaded as",
  );
}

/**
 * Step three: the copy's first bytes must be the declared type's signature. A
 * JPEG ticket spent on an HTML page of the same length is refused here, and
 * both objects are deleted.
 */
async function verify(uploadKey: string, recordedKey: string, contentType: string): Promise<void> {
  let start: Uint8Array;
  try {
    start = await readObjectStart(recordedKey, SIGNATURE_BYTES);
  } catch (error) {
    // Before the clean-up, which opens a transaction of its own: on the day
    // both the store and the database are unwell, the line that says what the
    // store did must already be written.
    log("error", "attachment.verify.failed", { key: recordedKey, error: errorName(error) });
    await queueAndDelete([recordedKey], "UPLOAD_REJECTED");
    throw conflict(STORAGE_UNREACHABLE_KEY, "Object storage did not answer");
  }
  if (!startsLike(contentType, start)) {
    await discardUpload(uploadKey, recordedKey);
    throw contentMismatch();
  }
}

/**
 * Step four: the row records the copy, the ticket is consumed, and the upload
 * key is queued for deletion — in one transaction. A copy nothing ends up
 * recording goes.
 */
async function record(
  input: Confirmation,
  copy: {
    readonly key: string;
    readonly day: BusinessDay;
    readonly contentType: string;
    readonly stored: Inspected;
  },
): Promise<{ attachment: AttachmentRecord; alreadyRecorded: boolean }> {
  let attachment: AttachmentRecord;
  try {
    attachment = await prisma.$transaction(async (tx) => {
      const created = await tx.attachment.create({
        data: {
          bucket: configuredBucket(),
          objectKey: copy.key,
          uploadKey: input.objectKey,
          // The day the key was minted over the caller's claim: the key is
          // what the object is actually filed under.
          capturedOn: businessDayToDate(copy.day),
          contentType: copy.contentType,
          sizeBytes: copy.stored.sizeBytes,
          // Deliberately not the browser's: it is attacker-controlled, usually
          // meaningless, and the privacy notice says it is not kept.
          fileName: null,
          caption: input.caption ?? null,
          uploadedById: input.uploadedById,
          clientMutationId: input.clientMutationId,
          ...subjectColumns(input.subject),
        },
      });
      // Consuming the ticket is what entitles this row to the object. The purge
      // may have taken it since it was read — and queued the object for
      // deletion — in which case recording the attachment would point at a
      // file about to disappear.
      const consumed = await tx.uploadTicket.deleteMany({ where: { objectKey: input.objectKey } });
      if (consumed.count !== 1) {
        throw conflict(UPLOAD_INCOMPLETE_KEY, "The upload ticket was already used or expired");
      }
      // The upload key has served its purpose. Its URL may still be live, and
      // nothing refers to what it holds.
      await queueObjectDeletions(tx, [{ objectKey: input.objectKey, reason: "UPLOAD_CONSUMED" }]);
      return created;
    });
  } catch (error) {
    // Nothing records the copy, so it goes.
    await queueAndDelete([copy.key], "UPLOAD_REJECTED");
    // Both `uploadKey` and `clientMutationId` are unique, and a replayed
    // confirmation violates both. Which one PostgreSQL reports depends on the
    // order it checks its indexes in, so the question asked here is the one
    // that actually settles it: is this request already recorded?
    if (isUniqueViolation(error)) {
      const existing = await prisma.attachment.findUnique({
        where: { clientMutationId: input.clientMutationId },
      });
      if (existing) {
        assertSameConfirmation(existing, input);
        return { attachment: existing, alreadyRecorded: true };
      }
      // Another confirmation, under another id, recorded this upload first.
      throw conflict(UPLOAD_INCOMPLETE_KEY, "The upload ticket was already used");
    }
    throw error;
  }
  await deleteQueuedObjects([input.objectKey]);
  return { attachment, alreadyRecorded: false };
}

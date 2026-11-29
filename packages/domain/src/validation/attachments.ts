import { z } from "zod";
import { ACCEPTED_CONTENT_TYPES, MAX_ATTACHMENT_BYTES } from "../attachments";
import { day } from "./primitives";

/**
 * What the attachment route reads: the record a photograph is about, in the
 * query string of a listing, and the two bodies of an upload — asking for a
 * ticket, then confirming what arrived.
 *
 * The device writes those bodies (`apps/web/src/lib/offline/attachments.ts`)
 * against the types below and the route parses them with the schemas, so the
 * two ends cannot disagree about a field's name. The route answers any refusal
 * with one generic sentence: nothing here is shown beside a field.
 */

/** One record, and only one: exactly one of these ids is set. */
export const attachmentSubjectSchema = z
  .object({
    expenseId: z.uuid().optional(),
    revenueId: z.uuid().optional(),
    contributionId: z.uuid().optional(),
    motorcycleId: z.uuid().optional(),
    driverId: z.uuid().optional(),
    logEntryId: z.uuid().optional(),
  })
  .refine((value) => Object.values(value).filter(Boolean).length === 1, {
    message: "attachment.oneSubject",
  });

/** The subject's columns, as a listing's query string names them: every key, once. */
export const ATTACHMENT_SUBJECT_FIELDS = Object.keys(
  attachmentSubjectSchema.shape,
) as readonly (keyof typeof attachmentSubjectSchema.shape)[];

const ticketRequest = z.object({
  intent: z.literal("ticket"),
  contentType: z.enum(ACCEPTED_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
  /** The day the photograph was taken on the device, when it says. */
  day: day.optional(),
});

const confirmRequest = z.object({
  intent: z.literal("confirm"),
  clientMutationId: z.uuid(),
  objectKey: z.string().min(1).max(400),
  subject: attachmentSubjectSchema,
  // No `fileName`: the original name is never stored, so it is not accepted
  // either. Anything an older queue still sends is dropped at the door.
  caption: z.string().max(500).nullish(),
});

/** Either step of an upload, told apart by its `intent`. */
export const attachmentRequestSchema = z.discriminatedUnion("intent", [
  ticketRequest,
  confirmRequest,
]);

/** The body that asks for somewhere to put the bytes. */
export type AttachmentTicketRequest = z.input<typeof ticketRequest>;

/** The body that says what arrived, and which record it documents. */
export type AttachmentConfirmRequest = z.input<typeof confirmRequest>;

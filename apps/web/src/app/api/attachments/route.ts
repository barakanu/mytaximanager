import { NextResponse } from "next/server";
import {
  ATTACHMENT_SUBJECT_FIELDS,
  attachmentRequestSchema,
  attachmentSubjectSchema,
} from "@mtm/domain/validation";
import {
  confirmUpload,
  listAttachmentsFor,
  isStorageConfigured,
  requestUpload,
} from "@mtm/services";
import {
  apiError,
  authenticate,
  errorResponse,
  invalidInput,
  readJson,
  refuseOtherAccount,
} from "@/lib/api-response";

/**
 * Attaching a photograph or a document to a record.
 *
 * Two steps, because the file never passes through this server: a GET-like POST
 * asks permission and returns a signed URL, the browser uploads straight to
 * storage, then a second call records what arrived. What each call carries is
 * the domain's (`@mtm/domain/validation`), which the device writes against.
 */

/**
 * How many documents of one record the list answers with. Far above what a
 * record gathers — uploads are capped per account and per day — so the bound
 * says what the answer may cost, not what a record may hold.
 */
const LISTED_ATTACHMENTS = 100;

export async function GET(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;

  const parameters = new URL(request.url).searchParams;
  const subject = attachmentSubjectSchema.safeParse(
    Object.fromEntries(
      ATTACHMENT_SUBJECT_FIELDS.map((name) => [name, parameters.get(name) ?? undefined]).filter(
        ([, value]) => value !== undefined,
      ),
    ),
  );
  if (!subject.success) return invalidInput();

  try {
    return NextResponse.json({
      attachments: await listAttachmentsFor(subject.data, user, LISTED_ATTACHMENTS),
    });
  } catch (error) {
    return errorResponse(error, "attachments.list.failed");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  const otherAccount = refuseOtherAccount(request, user.id);
  if (otherAccount) return otherAccount;

  if (!isStorageConfigured()) {
    return apiError(503, "CONFLICT", "attachment.storageUnavailable");
  }

  const read = await readJson(request);
  if (read instanceof NextResponse) return read;
  const parsed = attachmentRequestSchema.safeParse(read.body);
  if (!parsed.success) return invalidInput();

  // One reading of the clock for the request: the caps count back from it and
  // the ticket's day is the one it falls on, unless the device named another.
  const now = new Date();
  try {
    if (parsed.data.intent === "ticket") {
      const { contentType, sizeBytes, day } = parsed.data;
      return NextResponse.json(await requestUpload({ contentType, sizeBytes, day }, user, now));
    }

    // Who may attach to what is the service's to decide: a ticket names no
    // record, and until an object is bound to one it documents nothing.
    const { attachment, alreadyRecorded } = await confirmUpload(parsed.data, user, now);
    return NextResponse.json({ attachment, alreadyRecorded });
  } catch (error) {
    return errorResponse(error, "attachments.write.failed");
  }
}

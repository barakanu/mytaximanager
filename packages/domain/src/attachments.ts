/**
 * What may be attached to a record, and how it is handed back.
 *
 * Rules over a content type, a size and a file's first bytes, and nothing
 * else: no store, no network, no SDK. The whole of it can be read — and
 * tested — by someone who does not know the objects live in S3. The picker on
 * the phone filters for the same types, but that is a courtesy; the decision
 * is taken on the server, and the bytes are checked again once they have
 * arrived.
 *
 * One table says which types are accepted, what each is filed under and how
 * each file begins. Everything else is read from it: the list the upload
 * route validates against, the extension an object key ends in, the key shape
 * `@mtm/platform/storage` recognises, the signature check. Adding a type is one row.
 */

import { DomainRefusal } from "./errors";

export { carriesImageMetadata, withoutImageMetadata } from "./image-metadata";

interface AcceptedType {
  /** What an object of this type is filed under, in its key. */
  readonly extension: string;
  /** Whether the first `SIGNATURE_BYTES` of a file are this type's signature. */
  readonly startsLike: (bytes: Uint8Array) => boolean;
}

/** Whether `bytes` holds `expected` from `offset`. */
function holds(bytes: Uint8Array, offset: number, ...expected: number[]): boolean {
  return expected.every((value, index) => bytes[offset + index] === value);
}

function spells(bytes: Uint8Array, offset: number, text: string): boolean {
  return holds(bytes, offset, ...Array.from(text, (character) => character.charCodeAt(0)));
}

/** ISO base-media brands a phone's HEIC/HEIF photograph declares. */
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/**
 * What a phone camera and a scanner produce, and nothing else.
 *
 * An allowlist rather than a blocklist: the set of things worth attaching to a
 * repair is small and known, and everything outside it is either a mistake or
 * an attempt.
 */
const ACCEPTED = {
  "image/jpeg": { extension: "jpg", startsLike: (bytes) => holds(bytes, 0, 0xff, 0xd8, 0xff) },
  "image/png": {
    extension: "png",
    startsLike: (bytes) => holds(bytes, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  },
  "image/webp": {
    extension: "webp",
    startsLike: (bytes) => spells(bytes, 0, "RIFF") && spells(bytes, 8, "WEBP"),
  },
  "image/heic": {
    extension: "heic",
    startsLike: (bytes) =>
      spells(bytes, 4, "ftyp") && HEIC_BRANDS.has(String.fromCharCode(...bytes.subarray(8, 12))),
  },
  "application/pdf": { extension: "pdf", startsLike: (bytes) => spells(bytes, 0, "%PDF-") },
} as const satisfies Record<string, AcceptedType>;

export type AcceptedContentType = keyof typeof ACCEPTED;

export const ACCEPTED_CONTENT_TYPES = Object.keys(ACCEPTED) as readonly AcceptedContentType[];

function isAcceptedContentType(contentType: string): contentType is AcceptedContentType {
  return Object.hasOwn(ACCEPTED, contentType);
}

/** The extension an object of an accepted type is filed under. */
export function attachmentExtension(contentType: AcceptedContentType): string {
  return ACCEPTED[contentType].extension;
}

/** Comfortably above a phone photograph, far below anything that would hurt. */
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

/**
 * Whether a file may be stored: its type narrowed to an accepted one, or the
 * refusal, in the domain's one shape.
 *
 * Returned rather than thrown, so the caller decides what a refusal costs — a
 * request refused before a ticket is signed, or an upload that has already
 * arrived and must be removed from the bucket first.
 */
export type AttachmentJudgement =
  | { readonly accepted: true; readonly contentType: AcceptedContentType }
  | { readonly accepted: false; readonly refusal: DomainRefusal };

function refused(...refusal: ConstructorParameters<typeof DomainRefusal>): AttachmentJudgement {
  return { accepted: false, refusal: new DomainRefusal(...refusal) };
}

export function judgeAttachment(contentType: string, sizeBytes: number): AttachmentJudgement {
  if (!isAcceptedContentType(contentType)) {
    return refused(
      "attachment.unsupportedType",
      `"${contentType}" is not an accepted attachment type`,
    );
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    return refused("attachment.emptyFile", "An attachment cannot be empty");
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    return refused("attachment.tooLarge", `Attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`, {
      limit: Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024)),
    });
  }
  return { accepted: true, contentType };
}

/**
 * How a stored object is handed to a browser.
 *
 * A photograph is shown; anything else — a PDF — is downloaded. Either way the
 * type is the one recorded when the attachment was accepted, set on the
 * response by the signature rather than read from whatever the store holds,
 * so an object cannot talk its way into being rendered as a page.
 */
export function downloadDisposition(contentType: string): "inline" | "attachment" {
  return contentType.startsWith("image/") ? "inline" : "attachment";
}

/** Bytes `startsLike` needs to decide. */
export const SIGNATURE_BYTES = 16;

/**
 * Whether an object is the type it claims to be, from its first bytes.
 *
 * The type an upload was authorised for is a claim, and so is the one the store
 * recorded. The file's own signature is not a proof either — a polyglot can
 * start like a JPEG — but it is what every browser and viewer reads first, and
 * together with a type fixed on download it leaves nothing to sniff into a page.
 */
export function startsLike(contentType: string, bytes: Uint8Array): boolean {
  return isAcceptedContentType(contentType) && ACCEPTED[contentType].startsLike(bytes);
}

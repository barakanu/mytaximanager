import { describe, expect, it } from "vitest";
import {
  ACCEPTED_CONTENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  SIGNATURE_BYTES,
  attachmentExtension,
  downloadDisposition,
  judgeAttachment,
  startsLike,
} from "./attachments";
import { DomainRefusal } from "./errors";

describe("judgeAttachment", () => {
  it("accepts a JPEG under the size cap, as that type", () => {
    expect(judgeAttachment("image/jpeg", 1024)).toEqual({
      accepted: true,
      contentType: "image/jpeg",
    });
  });

  it("refuses a type that is not a photograph or a PDF", () => {
    expect(judgeAttachment("application/zip", 1024)).toMatchObject({
      accepted: false,
      refusal: { messageKey: "attachment.unsupportedType" },
    });
    // A name every object has is not a type this table accepts.
    expect(judgeAttachment("constructor", 1024)).toMatchObject({ accepted: false });
  });

  it("refuses an empty file with a reason of its own", () => {
    // Not `attachment.empty`, which is the empty list's label ("No
    // attachments."): a refusal has to say what is wrong with the file.
    for (const size of [0, -1, 1.5]) {
      expect(judgeAttachment("image/jpeg", size)).toMatchObject({
        accepted: false,
        refusal: { messageKey: "attachment.emptyFile" },
      });
    }
  });

  it("refuses a file over the cap and names the cap in megabytes", () => {
    expect(judgeAttachment("image/jpeg", MAX_ATTACHMENT_BYTES)).toMatchObject({ accepted: true });
    const verdict = judgeAttachment("image/jpeg", MAX_ATTACHMENT_BYTES + 1);
    expect(verdict).toMatchObject({
      accepted: false,
      refusal: { messageKey: "attachment.tooLarge", params: { limit: 15 } },
    });
    // The domain's one refusal shape, which a service hands on with `refusedInput`.
    expect(verdict.accepted || verdict.refusal).toBeInstanceOf(DomainRefusal);
  });
});

describe("the accepted types", () => {
  it("are what a phone camera and a scanner produce, each filed under its own extension", () => {
    expect(ACCEPTED_CONTENT_TYPES.map((type) => [type, attachmentExtension(type)])).toEqual([
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["image/webp", "webp"],
      ["image/heic", "heic"],
      ["application/pdf", "pdf"],
    ]);
  });

  it("refuses types a browser would execute or treat as a page", () => {
    for (const type of [
      "text/html",
      "application/javascript",
      "application/x-msdownload",
      "application/wasm",
      "image/svg+xml",
    ]) {
      expect(judgeAttachment(type, 1024), type).toMatchObject({
        accepted: false,
        refusal: { messageKey: "attachment.unsupportedType" },
      });
    }
  });
});

describe("startsLike", () => {
  const bytes = (...values: number[]) => {
    const buffer = new Uint8Array(SIGNATURE_BYTES);
    buffer.set(values);
    return buffer;
  };
  // The chunk sizes and box lengths below are written as escapes, not as the
  // raw bytes they used to be: a terminal renders a NUL as a space or swallows
  // it, so a fixture that decides whether a page can pose as a photograph was
  // unreadable in a diff and one retyping away from silently shifting by a byte.
  const text = (value: string) =>
    Uint8Array.from(value.padEnd(SIGNATURE_BYTES, " "), (character) => character.charCodeAt(0));

  it("recognises each accepted type by its own signature", () => {
    expect(startsLike("image/jpeg", bytes(0xff, 0xd8, 0xff, 0xe1))).toBe(true);
    expect(startsLike("image/png", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      true,
    );
    expect(startsLike("image/webp", text("RIFF\x00\x00\x00\x00WEBPVP8 "))).toBe(true);
    expect(startsLike("image/heic", text("\x00\x00\x00\x18ftypheic"))).toBe(true);
    expect(startsLike("image/heic", text("\x00\x00\x00\x18ftypmif1"))).toBe(true);
    expect(startsLike("application/pdf", text("%PDF-1.7"))).toBe(true);
  });

  it("refuses a page dressed as a photograph", () => {
    const page = text("<!doctype html><script>");
    for (const type of ACCEPTED_CONTENT_TYPES) {
      expect(startsLike(type, page)).toBe(false);
    }
  });

  it("refuses one accepted type passed off as another", () => {
    expect(startsLike("image/png", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(false);
    expect(startsLike("image/webp", text("RIFF\x00\x00\x00\x00WAVEfmt "))).toBe(false);
    expect(startsLike("image/heic", text("\x00\x00\x00\x18ftypisom"))).toBe(false);
  });

  it("refuses a type it does not know, and an empty or truncated object", () => {
    expect(startsLike("text/html", text("<html>"))).toBe(false);
    expect(startsLike("image/jpeg", new Uint8Array())).toBe(false);
    expect(startsLike("image/png", new Uint8Array([0x89, 0x50]))).toBe(false);
  });
});

describe("downloadDisposition", () => {
  it("shows a photograph and downloads everything else", () => {
    expect(downloadDisposition("image/jpeg")).toBe("inline");
    expect(downloadDisposition("image/heic")).toBe("inline");
    expect(downloadDisposition("application/pdf")).toBe("attachment");
    expect(downloadDisposition("text/html")).toBe("attachment");
  });
});

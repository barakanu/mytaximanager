import { blankHeicMetadata } from "./heic-metadata";
import { ascii, concat, startsWith, text, u16be, u32be, u32le } from "./image-bytes";

/**
 * What a photograph says besides its picture, taken out before it is kept.
 *
 * A phone writes where and when a picture was taken, and on what, into the
 * file itself: EXIF (GPS position, time, device and serial), XMP, IPTC,
 * comments. A receipt photographed at the garage would carry the manager's
 * position to every partner who opens it, and to every backup. The picture
 * compressed on the phone is re-encoded through a canvas, which writes none of
 * it — but a photograph smaller than its re-encoding is sent as it was taken,
 * a HEIC is never re-encoded, and the server does not take the device's word.
 *
 * So the bytes are walked by their container's own structure and every block
 * that is not the picture, or needed to draw it, is dropped: the image data
 * itself is copied untouched, never decoded or re-encoded, so what is recorded
 * is the picture that was sent. Kept: the colour profile, a JPEG's JFIF and
 * Adobe markers, a PNG's colour and transparency chunks, a WebP's frames. The
 * one fact of EXIF a viewer needs, which way up the picture is, is written
 * back alone in a JPEG, a PNG and an extended WebP. A HEIC keeps its structure byte for byte,
 * since every item in it is located by offset: its EXIF and XMP items are
 * overwritten with zeros instead, and its rotation is a property of its own.
 *
 * A file that cannot be walked as its type is answered `null`: whatever it
 * holds, it is not a photograph this module can vouch for.
 */

/** The types a photograph arrives in, each with its walker. */
const STRIPPERS = {
  "image/jpeg": stripJpeg,
  "image/png": stripPng,
  "image/webp": stripWebp,
  "image/heic": blankHeicMetadata,
} as const satisfies Record<string, (bytes: Uint8Array) => Uint8Array | null>;

/** Whether files of this type carry metadata this module removes. */
export function carriesImageMetadata(contentType: string): boolean {
  return Object.hasOwn(STRIPPERS, contentType);
}

/**
 * The photograph without its metadata, or `null` when the bytes are not a
 * file of that type. A type that carries none (`carriesImageMetadata`) is
 * answered as it is.
 */
export function withoutImageMetadata(contentType: string, bytes: Uint8Array): Uint8Array | null {
  if (!carriesImageMetadata(contentType)) return bytes;
  return STRIPPERS[contentType as keyof typeof STRIPPERS](bytes);
}

// ----------------------------------------------------------- Orientation

/** EXIF's Orientation tag, which says which way up the picture is drawn. */
const ORIENTATION_TAG = 0x0112;

/**
 * The orientation a TIFF block (EXIF's body) records in its first directory,
 * when it records one other than "as stored". Anything unreadable is no
 * orientation: the picture is then drawn as stored, which is what it is.
 */
function orientationOf(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const order = text(tiff, 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (at: number) => (little ? tiff[at]! | (tiff[at + 1]! << 8) : u16be(tiff, at));
  const u32 = (at: number) => (little ? u32le(tiff, at) : u32be(tiff, at));
  if (u16(2) !== 42) return null;
  const directory = u32(4);
  if (directory + 2 > tiff.length) return null;
  const count = u16(directory);
  for (let entry = 0; entry < count; entry += 1) {
    const at = directory + 2 + entry * 12;
    if (at + 12 > tiff.length) return null;
    // A SHORT, one of it, held in the entry itself.
    if (u16(at) === ORIENTATION_TAG && u16(at + 2) === 3 && u32(at + 4) === 1) {
      const value = u16(at + 8);
      return value >= 2 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** A TIFF block holding the orientation and nothing else: 26 bytes, big-endian. */
function orientationOnly(orientation: number): Uint8Array {
  // prettier-ignore
  return new Uint8Array([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, first directory at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, // Orientation, SHORT, one
    0x00, orientation, 0x00, 0x00, // its value
    0x00, 0x00, 0x00, 0x00, // no next directory
  ]);
}

// ------------------------------------------------------------------- JPEG

const EXIF_HEADER = "Exif\0\0";

/**
 * Markers kept whatever they say: the ones that draw the picture. Everything
 * from APP0 to APP15 and every comment is judged below; any other marker is
 * the image's own (tables, frame, scans, restart interval) and is kept.
 */
function keepsApplicationSegment(marker: number, segment: Uint8Array): boolean {
  // JFIF (and its thumbnail, which is pixels), the ICC profile a colour
  // photograph is drawn with, and Adobe's colour transform.
  if (marker === 0xe0) return startsWith(segment, 4, "JFIF\0");
  if (marker === 0xe2) return startsWith(segment, 4, "ICC_PROFILE\0");
  if (marker === 0xee) return startsWith(segment, 4, "Adobe");
  return false;
}

function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let orientation: number | null = null;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // Any number of fill bytes may precede a marker.
    while (bytes[at + 1] === 0xff) at += 1;
    const marker = bytes[at + 1];
    if (marker === undefined) return null;
    if (marker === 0xd9) {
      // The end of the image. Whatever a camera appends after it — a second
      // picture, a video, a vendor's trailer — goes with the metadata.
      kept.push(bytes.subarray(at, at + 2));
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      kept.push(bytes.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > bytes.length) return null;
    const end = at + 2 + u16be(bytes, at + 2);
    if (end > bytes.length || end < at + 4) return null;
    const segment = bytes.subarray(at, end);

    if (marker === 0xe1 && startsWith(segment, 4, EXIF_HEADER)) {
      orientation ??= orientationOf(segment.subarray(4 + EXIF_HEADER.length));
    } else if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) {
      kept.push(segment);
    } else if (keepsApplicationSegment(marker, segment)) {
      kept.push(segment);
    }
    at = end;

    if (marker === 0xda) {
      // A scan's entropy-coded data runs to the next marker that is neither
      // a stuffed byte (FF 00) nor a restart (FF D0–D7), and is copied as is.
      let scanEnd = at;
      while (scanEnd + 1 < bytes.length) {
        const next = bytes[scanEnd + 1]!;
        if (
          bytes[scanEnd] === 0xff &&
          next !== 0x00 &&
          next !== 0xff &&
          (next < 0xd0 || next > 0xd7)
        ) {
          break;
        }
        scanEnd += 1;
      }
      // Cut short, the picture is kept as far as it goes.
      if (scanEnd + 1 >= bytes.length) scanEnd = bytes.length;
      kept.push(bytes.subarray(at, scanEnd));
      at = scanEnd;
    }
  }
  if (orientation !== null) {
    const body = concat([ascii(EXIF_HEADER), orientationOnly(orientation)]);
    const length = body.length + 2;
    const app1 = concat([new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff]), body]);
    // Right after the start of image, or after JFIF when there is one, which
    // readers expect first.
    const afterJfif = kept[1] && kept[1][1] === 0xe0 ? 2 : 1;
    kept.splice(afterJfif, 0, app1);
  }
  return concat(kept);
}

// -------------------------------------------------------------------- PNG

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The chunks a PNG is drawn from: the critical four, colour and transparency,
 * the pixel size, and an animation's frames. Text, time and EXIF are not
 * among them.
 */
const PNG_KEPT = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "cICP",
  "mDCV",
  "cLLI",
  "bKGD",
  "hIST",
  "pHYs",
  "sPLT",
  "acTL",
  "fcTL",
  "fdAT",
]);

let crcTable: Uint32Array | undefined;

/** CRC-32 as PNG computes it over a chunk's type and data. */
function crc32(bytes: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([ascii(type), data]);
  const chunk = new Uint8Array(body.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(body, 4);
  view.setUint32(chunk.length - 4, crc32(body));
  return chunk;
}

function stripPng(bytes: Uint8Array): Uint8Array | null {
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let orientation: number | null = null;
  let at = 8;
  let ended = false;
  while (!ended) {
    if (at + 12 > bytes.length) return null;
    const end = at + 12 + u32be(bytes, at);
    if (end > bytes.length) return null;
    const type = text(bytes, at + 4, 4);
    if (at === 8 && type !== "IHDR") return null;
    if (type === "eXIf") orientation ??= orientationOf(bytes.subarray(at + 8, end - 4));
    else if (PNG_KEPT.has(type)) kept.push(bytes.subarray(at, end));
    // Whatever follows the end of the image goes with the metadata.
    ended = type === "IEND";
    at = end;
  }
  // Before the image data, where the format allows it.
  if (orientation !== null) kept.splice(2, 0, pngChunk("eXIf", orientationOnly(orientation)));
  return concat(kept);
}

// ------------------------------------------------------------------- WebP

/** VP8X's flags for the EXIF and XMP chunks it announces. */
const WEBP_EXIF_FLAG = 0x08;
const WEBP_XMP_FLAG = 0x04;

/** The chunks a WebP is drawn from, still or animated, with its colour profile. */
const WEBP_KEPT = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function stripWebp(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 12 || !startsWith(bytes, 0, "RIFF") || !startsWith(bytes, 8, "WEBP")) {
    return null;
  }
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.length) return null;
  const kept: Uint8Array[] = [];
  let header: Uint8Array | null = null;
  let orientation: number | null = null;
  let at = 12;
  while (at < riffEnd) {
    if (at + 8 > riffEnd) return null;
    const size = u32le(bytes, at + 4);
    // Every chunk is padded to an even length.
    const end = at + 8 + size + (size % 2);
    if (end > riffEnd) return null;
    const type = text(bytes, at, 4);
    if (type === "VP8X" && size >= 1) {
      // What it announces now matches what is left: no XMP, and EXIF only
      // when the orientation is written back below.
      header = bytes.slice(at, end);
      header[8] = header[8]! & ~(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
      kept.push(header);
    } else if (type === "EXIF") {
      const body = bytes.subarray(at + 8, at + 8 + size);
      orientation ??= orientationOf(
        startsWith(body, 0, EXIF_HEADER) ? body.subarray(EXIF_HEADER.length) : body,
      );
    } else if (WEBP_KEPT.has(type)) {
      kept.push(bytes.subarray(at, end));
    }
    at = end;
  }
  if (kept.length === 0) return null;
  // After the image data, where the format puts it; only an extended file
  // announces one.
  if (header && orientation !== null) {
    header[8] = header[8]! | WEBP_EXIF_FLAG;
    const tiff = orientationOnly(orientation);
    kept.push(concat([ascii("EXIF"), Uint8Array.of(tiff.length, 0, 0, 0), tiff]));
  }
  const body = concat(kept);
  const riff = bytes.slice(0, 12);
  new DataView(riff.buffer).setUint32(4, body.length + 4, true);
  return concat([riff, body]);
}

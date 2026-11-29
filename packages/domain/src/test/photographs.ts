/**
 * Photographs as a phone writes them, with where they were taken inside: EXIF
 * with a GPS directory, XMP, IPTC, a comment, a vendor's trailer — built byte
 * by byte, since a binary cannot be committed (`pnpm check:private-data`).
 *
 * Each is walkable by its container's rules, which is what the stripper reads;
 * none decodes to a picture. What each hides is `WHERE`, written as text in
 * every block that may carry it, and the GPS directory's own tag.
 *
 * Exported as `@mtm/domain/testing` for the services suite, which confirms an
 * upload of one.
 */

/** The sentence every metadata block of these files carries. */
export const WHERE = "taken at the garage by the river";

/** Bytes of the GPS directory's pointer in a big-endian TIFF entry: tag 0x8825, LONG. */
export const GPS_POINTER = [0x88, 0x25, 0x00, 0x04] as const;

function ascii(value: string): number[] {
  return Array.from(value, (character) => character.charCodeAt(0));
}

function u16(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function u32le(value: number): number[] {
  return u32(value).reverse();
}

/** Whether `needle` occurs in `bytes`. */
export function contains(bytes: Uint8Array, needle: readonly number[] | string): boolean {
  const wanted = typeof needle === "string" ? ascii(needle) : needle;
  outer: for (let at = 0; at + wanted.length <= bytes.length; at += 1) {
    for (let index = 0; index < wanted.length; index += 1) {
      if (bytes[at + index] !== wanted[index]) continue outer;
    }
    return true;
  }
  return false;
}

interface Entry {
  readonly tag: number;
  readonly type: 2 | 3 | 4 | 5;
  readonly values: readonly number[];
}

function encoded(entry: Entry): number[] {
  if (entry.type === 2) return entry.values.slice();
  if (entry.type === 3) return entry.values.flatMap(u16);
  // A LONG, or a RATIONAL's two LONGs.
  return entry.values.flatMap(u32);
}

/** One directory written at `at`, with the values longer than four bytes right after it. */
function directory(entries: readonly Entry[], at: number): number[] {
  const out: number[] = [...u16(entries.length)];
  const overflow: number[] = [];
  const dataAt = at + 2 + entries.length * 12 + 4;
  for (const entry of entries) {
    const value = encoded(entry);
    const count = entry.type === 5 ? entry.values.length / 2 : entry.values.length;
    out.push(...u16(entry.tag), ...u16(entry.type), ...u32(count));
    if (value.length <= 4) {
      out.push(...value, ...Array<number>(4 - value.length).fill(0));
    } else {
      out.push(...u32(dataAt + overflow.length));
      overflow.push(...value, ...(value.length % 2 ? [0] : []));
    }
  }
  out.push(...u32(0), ...overflow);
  return out;
}

/**
 * A big-endian TIFF block as EXIF holds it: a description, a make, the
 * orientation, and a GPS directory with a latitude and a longitude.
 */
export function exifWithLocation(orientation = 6): Uint8Array {
  const text = (value: string) => [...ascii(value), 0];
  const first = (gpsAt: number): Entry[] => [
    { tag: 0x010e, type: 2, values: text(WHERE) },
    { tag: 0x010f, type: 2, values: text("TestPhone") },
    { tag: 0x0112, type: 3, values: [orientation] },
    { tag: 0x8825, type: 4, values: [gpsAt] },
  ];
  const gps: Entry[] = [
    { tag: 0x0001, type: 2, values: text("S") },
    { tag: 0x0002, type: 5, values: [4, 1, 47, 1, 4900, 100] },
    { tag: 0x0003, type: 2, values: text("E") },
    { tag: 0x0004, type: 5, values: [11, 1, 51, 1, 4900, 100] },
  ];
  const ifd0Length = directory(first(0), 8).length;
  const gpsAt = 8 + ifd0Length;
  return Uint8Array.from([
    ...ascii("MM"),
    ...u16(42),
    ...u32(8),
    ...directory(first(gpsAt), 8),
    ...directory(gps, gpsAt),
  ]);
}

const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description exif:GPSLatitude="4,47.8S" dc:description="${WHERE}"/></x:xmpmeta>`;

// ------------------------------------------------------------------- JPEG

function segment(marker: number, payload: readonly number[]): number[] {
  return [0xff, marker, ...u16(payload.length + 2), ...payload];
}

/** The segments a JPEG is drawn from, around one scan. */
function jpegPicture(): number[] {
  return [
    ...segment(0xdb, [0x00, ...Array<number>(64).fill(1)]),
    ...segment(0xc0, [8, ...u16(1), ...u16(1), 1, 1, 0x11, 0]),
    ...segment(0xc4, [0x00, ...Array<number>(16).fill(0)]),
    ...segment(0xda, [1, 1, 0, 0, 0x3f, 0]),
    // Entropy-coded data, with a stuffed byte and a restart marker in it.
    0x12,
    0xff,
    0x00,
    0x34,
    0xff,
    0xd0,
    0x56,
  ];
}

export const JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, ...u16(1), ...u16(1), 0, 0]);
export const ICC_SEGMENT = segment(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1, ...ascii("colour")]);

/** A JPEG as a phone writes it, and the same picture with only what draws it. */
export function jpegWithLocation(orientation = 6): { file: Uint8Array; picture: Uint8Array } {
  const picture = jpegPicture();
  const file = Uint8Array.from([
    0xff,
    0xd8,
    ...JFIF,
    ...segment(0xe1, [...ascii("Exif"), 0, 0, ...exifWithLocation(orientation)]),
    ...segment(0xe1, [...ascii("http://ns.adobe.com/xap/1.0/"), 0, ...ascii(XMP)]),
    ...ICC_SEGMENT,
    ...segment(0xed, [...ascii("Photoshop 3.0"), 0, ...ascii(WHERE)]),
    ...segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]),
    ...segment(0xfe, ascii(WHERE)),
    ...picture,
    0xff,
    0xd9,
    // A vendor's trailer after the end of the image.
    ...ascii(WHERE),
  ]);
  return {
    file,
    picture: Uint8Array.from([
      0xff,
      0xd8,
      ...JFIF,
      ...ICC_SEGMENT,
      ...segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]),
      ...picture,
      0xff,
      0xd9,
    ]),
  };
}

/** A JPEG with no metadata at all: what a canvas writes. */
export function plainJpeg(padding = 0): Uint8Array {
  const picture = jpegPicture();
  // Padding goes in the scan, where it changes no structure.
  return Uint8Array.from([
    0xff,
    0xd8,
    ...JFIF,
    ...picture,
    ...Array<number>(padding).fill(0x20),
    0xff,
    0xd9,
  ]);
}

// -------------------------------------------------------------------- PNG

let table: number[] | undefined;

export function crc32(bytes: readonly number[]): number {
  table ??= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: readonly number[]): number[] {
  const body = [...ascii(type), ...data];
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

const IHDR = chunk("IHDR", [...u32(1), ...u32(1), 8, 2, 0, 0, 0]);

/** A PNG with its text, time and EXIF, and the same picture without them. */
export function pngWithLocation(): { file: Uint8Array; picture: number[][] } {
  const colour = chunk("sRGB", [0]);
  const data = chunk("IDAT", [0x78, 0x9c, 0x63, 0x60, 0x00, 0x00]);
  const end = chunk("IEND", []);
  return {
    file: Uint8Array.from([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      ...IHDR,
      ...colour,
      ...chunk("tEXt", [...ascii("Comment"), 0, ...ascii(WHERE)]),
      ...chunk("iTXt", [...ascii("XML:com.adobe.xmp"), 0, 0, 0, 0, 0, ...ascii(XMP)]),
      ...chunk("tIME", [...u16(2026), 9, 27, 12, 0, 0]),
      ...chunk("eXIf", [...exifWithLocation()]),
      ...data,
      ...end,
      ...ascii(WHERE),
    ]),
    picture: [IHDR, colour, data, end],
  };
}

// ------------------------------------------------------------------- WebP

function riffChunk(type: string, data: readonly number[]): number[] {
  return [...ascii(type), ...u32le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
}

/** An extended WebP announcing a colour profile, EXIF and XMP, each present. */
export function webpWithLocation(exifHeader = false): Uint8Array {
  const flags = 0x20 | 0x08 | 0x04;
  const body = [
    ...ascii("WEBP"),
    ...riffChunk("VP8X", [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    ...riffChunk("ICCP", ascii("colour")),
    // An odd size, padded.
    ...riffChunk("VP8L", [0x2f, 0, 0, 0, 0x10]),
    // Some writers put EXIF's own "Exif\0\0" before the TIFF block, as a JPEG does.
    ...riffChunk("EXIF", [...(exifHeader ? [...ascii("Exif"), 0, 0] : []), ...exifWithLocation()]),
    ...riffChunk("XMP ", ascii(XMP)),
    ...riffChunk("ZZZZ", ascii(WHERE)),
  ];
  return Uint8Array.from([...ascii("RIFF"), ...u32le(body.length), ...body]);
}

// ------------------------------------------------------------------- HEIC

function box(type: string, content: readonly number[]): number[] {
  return [...u32(content.length + 8), ...ascii(type), ...content];
}

function fullBox(type: string, version: number, content: readonly number[]): number[] {
  return box(type, [version, 0, 0, 0, ...content]);
}

/** A big-endian unsigned integer in `size` bytes (0, 4 or 8). */
function uint(value: number, size: number): number[] {
  return size === 0 ? [] : size === 4 ? u32(value) : [...u32(0), ...u32(value)];
}

/**
 * How the boxes of a HEIC are laid out. Every version and field width the
 * format allows a writer to pick; an iPhone's choice is the default.
 */
export interface HeicLayout {
  readonly iinfVersion?: 0 | 1;
  readonly infeVersion?: 2 | 3;
  readonly ilocVersion?: 0 | 1 | 2;
  readonly offsetSize?: 4 | 8;
  readonly baseOffsetSize?: 0 | 4 | 8;
  readonly indexSize?: 0 | 4;
  /** The media data box's size: written, as a 64-bit large size, or "to the end". */
  readonly mdat?: "sized" | "large" | "to-end";
  /** Each metadata item's length written as zero, which means "to the end of its data". */
  readonly lengthsToTheEnd?: boolean;
}

/**
 * A HEIC laid out as a phone writes one: a picture item and an EXIF item in
 * the media data, and an XMP item in the item data box (in the media data too
 * under an item location box of version 0, which has no construction method),
 * each located by offset. `exif` and `xmp` are where those bytes sit, so a
 * test can read them back.
 */
export function heicWithLocation({
  iinfVersion = 0,
  infeVersion = 2,
  ilocVersion = 1,
  offsetSize = 4,
  baseOffsetSize = 0,
  indexSize = 0,
  mdat = "sized",
  lengthsToTheEnd = false,
}: HeicLayout = {}): {
  file: Uint8Array;
  image: readonly [number, number];
  exif: readonly [number, number];
  xmp: readonly [number, number];
} {
  const image = [0x00, 0x00, 0x00, 0x10, ...Array<number>(12).fill(0x55)];
  const exif = [...u32(0), ...exifWithLocation()];
  const xmp = ascii(XMP);
  const inIdat = ilocVersion > 0;
  const id = (value: number) => (ilocVersion === 2 ? u32(value) : u16(value));
  const infe = (itemId: number, type: string, rest: readonly number[] = [0]) =>
    fullBox("infe", infeVersion, [
      ...(infeVersion === 2 ? u16(itemId) : u32(itemId)),
      ...u16(0),
      ...ascii(type),
      ...rest,
    ]);
  /** One item's location: `base` and `offset` add up to where it starts. */
  const location = (itemId: number, method: number, start: number, length: number) => {
    const base = baseOffsetSize === 0 ? 0 : start;
    return [
      ...id(itemId),
      ...(ilocVersion === 0 ? [] : u16(method)),
      ...u16(0),
      ...uint(base, baseOffsetSize),
      ...u16(1),
      ...uint(0, indexSize),
      ...uint(start - base, offsetSize),
      ...uint(length, offsetSize),
    ];
  };
  const meta = (imageAt: number, exifAt: number, xmpAt: number) =>
    fullBox("meta", 0, [
      ...fullBox("hdlr", 0, [...u32(0), ...ascii("pict"), ...u32(0), ...u32(0), ...u32(0), 0]),
      ...fullBox("pitm", 0, u16(1)),
      ...fullBox("iinf", iinfVersion, [
        ...(iinfVersion === 0 ? u16(4) : u32(4)),
        ...infe(1, "hvc1"),
        ...infe(2, "Exif"),
        ...infe(3, "mime", [0, ...ascii("application/rdf+xml"), 0]),
        // An item information entry of version 1 names no type.
        ...fullBox("infe", 1, [...u16(4), ...u16(0), 0, 0]),
      ]),
      ...fullBox("iloc", ilocVersion, [
        (offsetSize << 4) | offsetSize,
        (baseOffsetSize << 4) | (ilocVersion === 0 ? 0 : indexSize),
        ...(ilocVersion === 2 ? u32(3) : u16(3)),
        ...location(1, 0, imageAt, image.length),
        ...location(2, 0, exifAt, lengthsToTheEnd ? 0 : exif.length),
        ...location(3, inIdat ? 1 : 0, inIdat ? 0 : xmpAt, lengthsToTheEnd ? 0 : xmp.length),
      ]),
      ...(inIdat ? box("idat", xmp) : []),
    ]);
  const ftyp = box("ftyp", [...ascii("heic"), ...u32(0), ...ascii("mif1"), ...ascii("heic")]);
  const metaLength = meta(0, 0, 0).length;
  const header = mdat === "large" ? 16 : 8;
  const imageAt = ftyp.length + metaLength + header;
  // The metadata last, so that "to the end" is where it ends.
  const xmpAt = imageAt + image.length;
  const exifAt = inIdat ? xmpAt : xmpAt + xmp.length;
  const content = [...image, ...(inIdat ? [] : xmp), ...exif];
  const mdatBox =
    mdat === "large"
      ? [...u32(1), ...ascii("mdat"), ...u32(0), ...u32(content.length + 16), ...content]
      : [...u32(mdat === "to-end" ? 0 : content.length + 8), ...ascii("mdat"), ...content];
  const idatAt = ftyp.length + metaLength - (xmp.length + 8) + 8;
  const at = inIdat ? idatAt : xmpAt;
  return {
    file: Uint8Array.from([...ftyp, ...meta(imageAt, exifAt, xmpAt), ...mdatBox]),
    image: [imageAt, imageAt + image.length],
    exif: [exifAt, exifAt + exif.length],
    xmp: [at, at + xmp.length],
  };
}

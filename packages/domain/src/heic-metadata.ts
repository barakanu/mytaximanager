import { text, u16be, u32be } from "./image-bytes";

/**
 * A HEIC's metadata blanked in place (`image-metadata.ts` says why).
 *
 * Every item of a HEIC — the picture's tiles, its EXIF, its XMP — is located
 * by offset from the item location box, so removing bytes would move every
 * item after them. The EXIF and XMP items are overwritten with zeros instead,
 * the file keeping its length and every offset; the picture's rotation is a
 * property of its own and is not in them.
 */

interface Box {
  readonly type: string;
  /** Where its content starts, after the size, the type and a large size. */
  readonly start: number;
  readonly end: number;
}

/** The boxes laid end to end between `from` and `to`, or `null` when they do not fit. */
function boxesIn(bytes: Uint8Array, from: number, to: number): Box[] | null {
  const boxes: Box[] = [];
  let at = from;
  while (at < to) {
    if (at + 8 > to) return null;
    let size = u32be(bytes, at);
    let start = at + 8;
    if (size === 1) {
      if (at + 16 > to) return null;
      // A 64-bit size; a phone's photograph never needs its high half.
      if (u32be(bytes, at + 8) !== 0) return null;
      size = u32be(bytes, at + 12);
      start = at + 16;
    } else if (size === 0) {
      size = to - at;
    }
    const end = at + size;
    if (end > to || end < start) return null;
    boxes.push({ type: text(bytes, at + 4, 4), start, end });
    at = end;
  }
  return boxes;
}

/** A big-endian unsigned integer of 0, 4 or 8 bytes; `null` beyond what a file offset needs. */
function uintOf(bytes: Uint8Array, at: number, size: number): number | null {
  if (size === 0) return 0;
  if (size === 4) return u32be(bytes, at);
  if (size === 8) return u32be(bytes, at) === 0 ? u32be(bytes, at + 4) : null;
  return null;
}

/**
 * The item ids of a HEIC's metadata, from its item information box: EXIF
 * items, and XMP stored as an item of type `mime`.
 */
function metadataItems(bytes: Uint8Array, iinf: Box): Set<number> | null {
  const version = bytes[iinf.start]!;
  const entries = iinf.start + 4 + (version === 0 ? 2 : 4);
  const boxes = boxesIn(bytes, entries, iinf.end);
  if (!boxes) return null;
  const items = new Set<number>();
  // Every child is an item information entry.
  for (const infe of boxes) {
    const infeVersion = bytes[infe.start]!;
    // Versions 0 and 1 carry no item type, and no metadata a phone writes.
    if (infeVersion < 2) continue;
    const wide = infeVersion > 2;
    const id = wide ? u32be(bytes, infe.start + 4) : u16be(bytes, infe.start + 4);
    const typeAt = infe.start + (wide ? 10 : 8);
    const type = text(bytes, typeAt, 4);
    if (type === "Exif") items.add(id);
    if (type === "mime") {
      // Its name, then its content type, each ended by a zero.
      const rest = text(bytes, typeAt + 4, infe.end - typeAt - 4).split("\0");
      if (rest[1]?.toLowerCase().includes("rdf+xml")) items.add(id);
    }
  }
  return items;
}

/** The byte ranges the item location box gives the named items, in the file. */
function itemRanges(
  bytes: Uint8Array,
  iloc: Box,
  items: ReadonlySet<number>,
  idat: Box | undefined,
): [number, number][] | null {
  const version = bytes[iloc.start]!;
  let at = iloc.start + 4;
  const offsetSize = bytes[at]! >> 4;
  const lengthSize = bytes[at]! & 0x0f;
  const baseOffsetSize = bytes[at + 1]! >> 4;
  const indexSize = version === 0 ? 0 : bytes[at + 1]! & 0x0f;
  at += 2;
  const count = version < 2 ? u16be(bytes, at) : u32be(bytes, at);
  at += version < 2 ? 2 : 4;
  const ranges: [number, number][] = [];
  for (let item = 0; item < count; item += 1) {
    if (at + 8 > iloc.end) return null;
    const id = version < 2 ? u16be(bytes, at) : u32be(bytes, at);
    at += version < 2 ? 2 : 4;
    const method = version === 0 ? 0 : u16be(bytes, at) & 0x0f;
    if (version !== 0) at += 2;
    at += 2; // data reference index
    const base = uintOf(bytes, at, baseOffsetSize);
    at += baseOffsetSize;
    const extents = u16be(bytes, at);
    at += 2;
    for (let extent = 0; extent < extents; extent += 1) {
      at += indexSize;
      const offset = uintOf(bytes, at, offsetSize);
      at += offsetSize;
      const length = uintOf(bytes, at, lengthSize);
      at += lengthSize;
      if (at > iloc.end || base === null || offset === null || length === null) return null;
      if (!items.has(id)) continue;
      // In the file, or in the item data box; an item made of other items'
      // bytes is nothing a phone writes for its metadata.
      const origin = method === 0 ? 0 : method === 1 && idat ? idat.start : null;
      if (origin === null) return null;
      const start = origin + base + offset;
      const end = length === 0 ? (method === 1 ? idat!.end : bytes.length) : start + length;
      if (end > bytes.length) return null;
      ranges.push([start, end]);
    }
  }
  return ranges;
}

export function blankHeicMetadata(bytes: Uint8Array): Uint8Array | null {
  const top = boxesIn(bytes, 0, bytes.length);
  const meta = top?.find((box) => box.type === "meta");
  if (!top || top[0]?.type !== "ftyp" || !meta) return null;
  // A full box: its version and flags come before its children.
  const children = boxesIn(bytes, meta.start + 4, meta.end);
  if (!children) return null;
  const iinf = children.find((box) => box.type === "iinf");
  const iloc = children.find((box) => box.type === "iloc");
  const idat = children.find((box) => box.type === "idat");
  const out = bytes.slice();
  if (!iinf) return out;
  const items = metadataItems(bytes, iinf);
  if (!items) return null;
  if (items.size === 0) return out;
  if (!iloc) return null;
  const ranges = itemRanges(bytes, iloc, items, idat);
  if (!ranges) return null;
  for (const [start, end] of ranges) out.fill(0, start, end);
  return out;
}

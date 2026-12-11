import { describe, expect, it } from "vitest";
import { carriesImageMetadata, withoutImageMetadata } from "./attachments";
import {
  GPS_POINTER,
  ICC_SEGMENT,
  JFIF,
  WHERE,
  contains,
  crc32,
  exifWithLocation,
  type HeicLayout,
  heicWithLocation,
  jpegWithLocation,
  plainJpeg,
  pngWithLocation,
  webpWithLocation,
} from "./test/photographs";

/**
 * A photograph's metadata taken out, and its picture left as it was sent.
 *
 * Every fixture hides the same sentence in every block that may carry it —
 * EXIF, the GPS directory, XMP, IPTC, a comment, text chunks, a trailer — and
 * each case proves the sentence and the GPS directory are gone, what draws the
 * picture is byte for byte what arrived, and a file that cannot be walked as
 * its type is refused.
 */

const strip = (contentType: string, bytes: Uint8Array | readonly number[]) =>
  withoutImageMetadata(contentType, Uint8Array.from(bytes));

function expectNoLocation(bytes: Uint8Array | null): asserts bytes is Uint8Array {
  expect(bytes).not.toBeNull();
  expect(contains(bytes!, WHERE), "the hidden sentence").toBe(false);
  expect(contains(bytes!, GPS_POINTER), "the GPS directory").toBe(false);
  expect(contains(bytes!, "TestPhone"), "the device").toBe(false);
}

/** The orientation-only EXIF body this module writes back: 26 bytes of TIFF. */
function orientationTiff(orientation: number): number[] {
  // prettier-ignore
  return [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ];
}

describe("which types are walked", () => {
  it("is the four a camera writes, and not a document", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/heic"]) {
      expect(carriesImageMetadata(type), type).toBe(true);
    }
    expect(carriesImageMetadata("application/pdf")).toBe(false);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    expect(withoutImageMetadata("application/pdf", pdf)).toBe(pdf);
  });
});

describe("a JPEG", () => {
  it("keeps what draws it, and the orientation alone of its EXIF", () => {
    const { file, picture } = jpegWithLocation(6);
    const stripped = strip("image/jpeg", file);
    expectNoLocation(stripped);
    expect(contains(stripped, "http://ns.adobe.com/xap")).toBe(false);
    expect(contains(stripped, "Photoshop")).toBe(false);

    // The start of the image and JFIF, the orientation written back, then
    // every other segment that draws the picture, untouched, to its end.
    const app1 = [0xff, 0xe1, 0x00, 0x22, ...Array.from("Exif\0\0", (c) => c.charCodeAt(0))];
    expect([...stripped]).toEqual([
      ...picture.subarray(0, 2 + JFIF.length),
      ...app1,
      ...orientationTiff(6),
      ...picture.subarray(2 + JFIF.length),
    ]);
  });

  it("writes no EXIF back when the picture is drawn as stored", () => {
    const { file, picture } = jpegWithLocation(1);
    expect(strip("image/jpeg", file)).toEqual(picture);
  });

  it("puts the orientation first when there is no JFIF to follow", () => {
    const { file } = jpegWithLocation(3);
    const withoutJfif = [...file.subarray(0, 2), ...file.subarray(2 + JFIF.length)];
    const stripped = strip("image/jpeg", withoutJfif)!;
    expect([...stripped.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe1]);
    expect(contains(stripped, ICC_SEGMENT)).toBe(true);
  });

  it("comes back as it was sent when it carries nothing", () => {
    const plain = plainJpeg(10);
    expect(strip("image/jpeg", plain)).toEqual(plain);
  });

  it("keeps a picture cut short as far as it goes", () => {
    const plain = plainJpeg();
    const cut = plain.subarray(0, plain.length - 2);
    expect(strip("image/jpeg", cut)).toEqual(cut);
  });

  it("reads through fill bytes and the markers that stand alone", () => {
    const plain = plainJpeg();
    const filled = [0xff, 0xd8, 0xff, 0xff, 0xd0, 0xff, 0x01, ...plain.subarray(2)];
    const stripped = strip("image/jpeg", filled)!;
    expect([...stripped.subarray(0, 6)]).toEqual([0xff, 0xd8, 0xff, 0xd0, 0xff, 0x01]);
    expect(stripped.subarray(6)).toEqual(plain.subarray(2));
  });

  it("drops an EXIF it cannot read, and any other application block", () => {
    const plain = plainJpeg();
    const broken = [0x45, 0x78, 0x69, 0x66, 0, 0, ...Array.from("XX\0*", (c) => c.charCodeAt(0))];
    const segments = [
      [0xff, 0xe1, 0x00, broken.length + 2, ...broken],
      [0xff, 0xe0, 0x00, 0x06, 0x41, 0x56, 0x49, 0x31], // APP0 that is not JFIF
      [0xff, 0xe2, 0x00, 0x06, 0x4d, 0x50, 0x46, 0x00], // APP2 that is not a profile
      [0xff, 0xef, 0x00, 0x04, 0x00, 0x00],
    ];
    const file = [...plain.subarray(0, 2), ...segments.flat(), ...plain.subarray(2)];
    expect(strip("image/jpeg", file)).toEqual(plain);
  });

  it.each([
    ["no start of image", [0x00, 0x00, 0x00, 0x00]],
    ["too short", [0xff, 0xd8]],
    ["a byte where a marker should be", [0xff, 0xd8, 0x00, 0xe0]],
    ["a marker cut off", [0xff, 0xd8, 0xff]],
    ["fill bytes to the end", [0xff, 0xd8, 0xff, 0xff, 0xff]],
    ["a length cut off", [0xff, 0xd8, 0xff, 0xe0, 0x00]],
    ["a length past the end", [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x00]],
    ["a length shorter than itself", [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00, 0x00]],
    ["an HTML page", Array.from("<html><body>", (c) => c.charCodeAt(0))],
  ])("is refused with %s", (_, bytes) => {
    expect(strip("image/jpeg", bytes)).toBeNull();
  });
});

describe("the orientation read from EXIF", () => {
  const withExif = (tiff: readonly number[]) => {
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const plain = plainJpeg();
    return [
      ...plain.subarray(0, 2),
      0xff,
      0xe1,
      0x00,
      body.length + 2,
      ...body,
      ...plain.subarray(2),
    ];
  };

  it("is read in either byte order", () => {
    // Little-endian: "II", 42, the directory at 8, one entry, Orientation 8.
    // prettier-ignore
    const little = [
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00,
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ];
    const stripped = strip("image/jpeg", withExif(little))!;
    expect(contains(stripped, orientationTiff(8))).toBe(true);
  });

  it.each([
    ["too short", [0x4d, 0x4d]],
    ["no byte order", [0x58, 0x58, ...orientationTiff(6).slice(2)]],
    ["not 42", [...orientationTiff(6).slice(0, 2), 0x00, 0x2b, ...orientationTiff(6).slice(4)]],
    ["a directory past the end", [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x40]],
    ["an entry past the end", orientationTiff(6).slice(0, 16)],
    ["an orientation out of range", orientationTiff(9)],
    ["no orientation", [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00]],
  ])("is none when %s", (_, tiff) => {
    const stripped = strip("image/jpeg", withExif(tiff))!;
    expect(stripped).toEqual(plainJpeg());
  });
});

describe("a PNG", () => {
  it("keeps its picture chunks and writes the orientation back alone", () => {
    const { file, picture } = pngWithLocation();
    const stripped = strip("image/png", file);
    expectNoLocation(stripped);
    expect(contains(stripped, "tIME")).toBe(false);
    expect(contains(stripped, "iTXt")).toBe(false);

    const exifData = orientationTiff(6);
    const exifBody = [...Array.from("eXIf", (c) => c.charCodeAt(0)), ...exifData];
    const crc = crc32(exifBody);
    const eXIf = [
      0,
      0,
      0,
      exifData.length,
      ...exifBody,
      crc >>> 24,
      (crc >> 16) & 0xff,
      (crc >> 8) & 0xff,
      crc & 0xff,
    ];
    expect([...stripped]).toEqual([
      ...stripped.subarray(0, 8),
      ...picture[0]!,
      ...eXIf,
      ...picture.slice(1).flat(),
    ]);
    // The IEND chunk's CRC, a known value, checks the table.
    expect(crc32(Array.from("IEND", (c) => c.charCodeAt(0)))).toBe(0xae426082);
  });

  it.each([
    ["no signature", [0x89, 0x50, 0x4e, 0x47]],
    [
      "no IHDR first",
      () => [...pngWithLocation().file.subarray(0, 8), ...pngWithLocation().picture[3]!],
    ],
    ["a chunk cut off", () => [...pngWithLocation().file.subarray(0, 20)]],
    [
      "a length past the end",
      () => {
        const bytes = [...pngWithLocation().file];
        bytes[8] = 0x7f;
        return bytes;
      },
    ],
    ["no end", () => [...pngWithLocation().file.subarray(0, 8), ...pngWithLocation().picture[0]!]],
  ])("is refused with %s", (_, bytes) => {
    expect(strip("image/png", typeof bytes === "function" ? bytes() : bytes)).toBeNull();
  });
});

describe("a WebP", () => {
  it("keeps its frames and colour profile, and announces no EXIF or XMP", () => {
    const stripped = strip("image/webp", webpWithLocation());
    expectNoLocation(stripped);
    expect(contains(stripped, "XMP ")).toBe(false);
    expect(contains(stripped, "ZZZZ")).toBe(false);
    const text = String.fromCharCode(...stripped);
    expect(text.startsWith("RIFF")).toBe(true);
    expect(text.slice(8, 12)).toBe("WEBP");
    // The RIFF size is what is left.
    const size = stripped[4]! | (stripped[5]! << 8) | (stripped[6]! << 16) | (stripped[7]! << 24);
    expect(size).toBe(stripped.length - 8);
    // VP8X keeps the profile's flag, loses XMP's, and announces the EXIF
    // written back last, which holds the orientation alone.
    expect(text.slice(12, 16)).toBe("VP8X");
    expect(stripped[20]).toBe(0x20 | 0x08);
    expect(text).toContain("ICCP");
    expect(text).toContain("VP8L");
    expect([...stripped.subarray(stripped.length - 34)]).toEqual([
      ...Array.from("EXIF", (c) => c.charCodeAt(0)),
      26,
      0,
      0,
      0,
      ...orientationTiff(6),
    ]);
  });

  it("reads the orientation behind EXIF's own header too", () => {
    const plain = strip("image/webp", webpWithLocation())!;
    expect(strip("image/webp", webpWithLocation(true))).toEqual(plain);
  });

  it("drops EXIF from a simple one, which cannot announce it", () => {
    const riff = (body: number[]) => [
      ...Array.from("RIFF", (c) => c.charCodeAt(0)),
      body.length & 0xff,
      0,
      0,
      0,
      ...body,
    ];
    const picture = [...Array.from("VP8 ", (c) => c.charCodeAt(0)), 2, 0, 0, 0, 1, 2];
    const exif = [...exifWithLocation()];
    const withExif = riff([
      ...Array.from("WEBP", (c) => c.charCodeAt(0)),
      ...picture,
      ...Array.from("EXIF", (c) => c.charCodeAt(0)),
      exif.length,
      0,
      0,
      0,
      ...exif,
    ]);
    const stripped = strip("image/webp", withExif);
    expectNoLocation(stripped);
    expect(stripped).toEqual(
      Uint8Array.from(riff([...Array.from("WEBP", (c) => c.charCodeAt(0)), ...picture])),
    );
  });

  it("keeps an extended header too short to hold its flags as it is", () => {
    const body = [
      ...Array.from("WEBPVP8X", (c) => c.charCodeAt(0)),
      0,
      0,
      0,
      0,
      ...Array.from("VP8L", (c) => c.charCodeAt(0)),
      2,
      0,
      0,
      0,
      1,
      2,
    ];
    const file = [...Array.from("RIFF", (c) => c.charCodeAt(0)), body.length, 0, 0, 0, ...body];
    expect(strip("image/webp", file)).toEqual(Uint8Array.from(file));
  });

  it("comes back the same when it is a simple one", () => {
    const riff = (body: number[]) => [
      ...Array.from("RIFF", (c) => c.charCodeAt(0)),
      body.length & 0xff,
      0,
      0,
      0,
      ...body,
    ];
    const simple = riff([...Array.from("WEBPVP8 ", (c) => c.charCodeAt(0)), 2, 0, 0, 0, 1, 2]);
    expect(strip("image/webp", simple)).toEqual(Uint8Array.from(simple));
  });

  it.each([
    ["no RIFF", Array.from("RIFX0000WEBP", (c) => c.charCodeAt(0))],
    [
      "a RIFF size past the end",
      [
        ...Array.from("RIFF", (c) => c.charCodeAt(0)),
        0xff,
        0,
        0,
        0,
        ...Array.from("WEBP", (c) => c.charCodeAt(0)),
      ],
    ],
    [
      "a chunk header cut off",
      [
        ...Array.from("RIFF", (c) => c.charCodeAt(0)),
        8,
        0,
        0,
        0,
        ...Array.from("WEBPVP8 ", (c) => c.charCodeAt(0)),
      ],
    ],
    [
      "a chunk past the end",
      [
        ...Array.from("RIFF", (c) => c.charCodeAt(0)),
        12,
        0,
        0,
        0,
        ...Array.from("WEBPVP8 ", (c) => c.charCodeAt(0)),
        9,
        0,
        0,
        0,
      ],
    ],
    [
      "nothing to draw",
      [
        ...Array.from("RIFF", (c) => c.charCodeAt(0)),
        14,
        0,
        0,
        0,
        ...Array.from("WEBPZZZZ", (c) => c.charCodeAt(0)),
        2,
        0,
        0,
        0,
        1,
        2,
      ],
    ],
  ])("is refused with %s", (_, bytes) => {
    expect(strip("image/webp", bytes)).toBeNull();
  });
});

describe("a HEIC", () => {
  function expectBlanked(layout: HeicLayout = {}) {
    const { file, image, exif, xmp } = heicWithLocation(layout);
    const stripped = strip("image/heic", file);
    expectNoLocation(stripped);
    expect(stripped.length).toBe(file.length);
    for (const [start, end] of [exif, xmp]) {
      expect(stripped.subarray(start, end).every((byte) => byte === 0)).toBe(true);
    }
    // Everything else is the file as it came: the picture and every box.
    const outside = (at: number) => [exif, xmp].every(([start, end]) => at < start || at >= end);
    for (let at = 0; at < file.length; at += 1) {
      if (outside(at)) expect(stripped[at], `byte ${at}`).toBe(file[at]);
    }
    expect(stripped.subarray(...image)).toEqual(file.subarray(...image));
  }

  it("keeps every offset, and blanks its EXIF and XMP items", () => {
    expectBlanked();
  });

  it.each<[string, HeicLayout]>([
    ["an item list of version 1", { iinfVersion: 1 }],
    ["entries of version 3", { infeVersion: 3 }],
    ["locations of version 0, with no item data box", { ilocVersion: 0 }],
    ["locations of version 2", { ilocVersion: 2 }],
    ["eight-byte offsets and a base", { offsetSize: 8, baseOffsetSize: 8 }],
    ["four-byte bases and extent indexes", { baseOffsetSize: 4, indexSize: 4 }],
    ["a media data box with a large size", { mdat: "large" }],
    ["a media data box running to the end", { mdat: "to-end" }],
    ["lengths that run to the end of their data", { lengthsToTheEnd: true }],
    ["no data box and lengths to the end", { ilocVersion: 0, lengthsToTheEnd: true }],
  ])("reads %s", (_, layout) => {
    expectBlanked(layout);
  });

  /** The file with the four-letter name `from` spelt `to` wherever it first occurs. */
  function renamed(from: string, to: string, layout: HeicLayout = {}) {
    const bytes = heicWithLocation(layout).file.slice();
    const at = String.fromCharCode(...bytes).indexOf(from);
    bytes.set(
      Array.from(to, (c) => c.charCodeAt(0)),
      at,
    );
    return bytes;
  }

  /** The file with the 32-bit value before the name `name` set to `value`. */
  function resized(name: string, value: number, layout: HeicLayout = {}) {
    const bytes = heicWithLocation(layout).file.slice();
    const at = String.fromCharCode(...bytes).indexOf(name) - 4;
    new DataView(bytes.buffer).setUint32(at, value);
    return bytes;
  }

  it("comes back as it was when it holds no metadata item", () => {
    const bytes = renamed("mime", "uri ", {});
    bytes.set([0x68, 0x76, 0x63, 0x31], String.fromCharCode(...bytes).indexOf("Exif"));
    const stripped = strip("image/heic", bytes);
    expect(stripped).toEqual(bytes);
    expect(stripped).not.toBe(bytes);
  });

  it("comes back as it was when it lists no items at all", () => {
    const bytes = renamed("iinf", "free");
    expect(strip("image/heic", bytes)).toEqual(bytes);
  });

  it.each<[string, () => number[] | Uint8Array]>([
    ["no boxes", () => [0x00, 0x00, 0x00, 0x04]],
    ["no ftyp first", () => renamed("ftyp", "free")],
    ["no meta", () => [0, 0, 0, 12, ...Array.from("ftypheic", (c) => c.charCodeAt(0))]],
    ["a box header cut off", () => [...heicWithLocation().file, 0, 0, 0]],
    ["a box past its parent", () => resized("hdlr", 0xffff)],
    [
      "a large size cut off",
      () => [...heicWithLocation().file, 0, 0, 0, 1, 0x66, 0x72, 0x65, 0x65],
    ],
    [
      "a large size beyond four gigabytes",
      () => {
        const bytes = heicWithLocation({ mdat: "large" }).file.slice();
        const at = String.fromCharCode(...bytes).indexOf("mdat") + 4;
        bytes[at + 3] = 1;
        return bytes;
      },
    ],
    ["an item list that does not fit", () => resized("infe", 0xffff)],
    ["metadata items no location names", () => renamed("iloc", "free")],
    [
      "a location list cut short",
      () => {
        const bytes = heicWithLocation().file.slice();
        const at = String.fromCharCode(...bytes).indexOf("iloc") + 10;
        new DataView(bytes.buffer).setUint16(at, 40);
        return bytes;
      },
    ],
    [
      "a field width the format does not have",
      () => {
        const bytes = heicWithLocation().file.slice();
        bytes[String.fromCharCode(...bytes).indexOf("iloc") + 8] = 0x22;
        return bytes;
      },
    ],
    [
      "an item built from other items",
      () => {
        const bytes = heicWithLocation().file.slice();
        // The EXIF item's construction method, after its id.
        const at = String.fromCharCode(...bytes).indexOf("iloc") + 12 + 16 + 2;
        new DataView(bytes.buffer).setUint16(at, 2);
        return bytes;
      },
    ],
    ["an item in a data box that is not there", () => renamed("idat", "free")],
    [
      "an item past the end of the file",
      () => {
        const { file } = heicWithLocation({ mdat: "to-end" });
        return file.subarray(0, file.length - 4);
      },
    ],
  ])("is refused with %s", (_, bytes) => {
    expect(strip("image/heic", bytes())).toBeNull();
  });
});

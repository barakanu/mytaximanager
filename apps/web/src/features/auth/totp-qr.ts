/**
 * Tiny QR (byte mode, ECC M) → SVG, for `otpauth://` enrollment URIs.
 *
 * Enough for a typical authenticator URI (~90–120 bytes). No npm dependency.
 */

/** Reed-Solomon generator for ECC level M, by QR version (1–10). */
const ECC_CODEWORDS_M = [0, 10, 16, 26, 36, 48, 64, 72, 88, 110, 130] as const;
const DATA_CODEWORDS_M = [0, 16, 28, 44, 64, 86, 108, 124, 154, 182, 216] as const;

const ALIGNMENT_POSITIONS: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a]! + GF_LOG[b]!) % 255]!;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x = x << 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) >>> 0;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, GF_EXP[i]!)) >>> 0;
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], eccLen: number): number[] {
  const gen = rsGenerator(eccLen);
  const res = data.concat(new Array<number>(eccLen).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i]!;
    if (coef === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      res[i + j] = (res[i + j]! ^ gfMul(gen[j]!, coef)) >>> 0;
    }
  }
  return res.slice(data.length);
}

function bitBuffer(): {
  bits: number[];
  push(value: number, length: number): void;
  toBytes(): number[];
} {
  const bits: number[] = [];
  return {
    bits,
    push(value: number, length: number) {
      for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
    },
    toBytes() {
      const bytes: number[] = [];
      for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let j = 0; j < 8; j += 1) byte = (byte << 1) | (bits[i + j] ?? 0);
        bytes.push(byte);
      }
      return bytes;
    },
  };
}

function chooseVersion(byteLength: number): number {
  for (let version = 1; version <= 10; version += 1) {
    const capacity = DATA_CODEWORDS_M[version]! - 2 - (version >= 10 ? 1 : 0);
    // mode(4) + length(8 or 16) + data + terminator roughly in codewords
    const needed = Math.ceil((4 + (version >= 10 ? 16 : 8) + byteLength * 8 + 4) / 8);
    if (needed <= DATA_CODEWORDS_M[version]!) return version;
    void capacity;
  }
  throw new Error("TOTP URI is too long for the enrollment QR");
}

function encodeData(payload: Uint8Array, version: number): number[] {
  const buf = bitBuffer();
  buf.push(0b0100, 4); // byte mode
  buf.push(payload.length, version >= 10 ? 16 : 8);
  for (const byte of payload) buf.push(byte, 8);
  const capacityBits = DATA_CODEWORDS_M[version]! * 8;
  const remaining = capacityBits - buf.bits.length;
  buf.push(0, Math.min(4, remaining));
  while (buf.bits.length % 8 !== 0) buf.push(0, 1);
  const bytes = buf.toBytes();
  const pad = [0xec, 0x11];
  let padIndex = 0;
  while (bytes.length < DATA_CODEWORDS_M[version]!) {
    bytes.push(pad[padIndex % 2]!);
    padIndex += 1;
  }
  const ecc = rsEncode(bytes, ECC_CODEWORDS_M[version]!);
  return bytes.concat(ecc);
}

function moduleSize(version: number): number {
  return 21 + (version - 1) * 4;
}

function setFinder(modules: (boolean | null)[][], row: number, col: number): void {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= modules.length || cc >= modules.length) continue;
      const inFinder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      modules[rr]![cc] = inFinder && (onBorder || inCenter);
    }
  }
}

function setAlignment(modules: (boolean | null)[][], row: number, col: number): void {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      modules[row + r]![col + c] = Math.max(Math.abs(r), Math.abs(c)) === 2 || (r === 0 && c === 0);
    }
  }
}

function reservePatterns(modules: (boolean | null)[][], version: number): void {
  const size = modules.length;
  setFinder(modules, 0, 0);
  setFinder(modules, 0, size - 7);
  setFinder(modules, size - 7, 0);
  for (const row of ALIGNMENT_POSITIONS[version] ?? []) {
    for (const col of ALIGNMENT_POSITIONS[version] ?? []) {
      if (modules[row]![col] !== null) continue;
      setAlignment(modules, row, col);
    }
  }
  for (let i = 8; i < size - 8; i += 1) {
    modules[6]![i] ??= i % 2 === 0;
    modules[i]![6] ??= i % 2 === 0;
  }
  for (let i = 0; i < 9; i += 1) {
    modules[8]![i] ??= false;
    modules[i]![8] ??= false;
  }
  for (let i = 0; i < 8; i += 1) {
    modules[8]![size - 1 - i] ??= false;
    modules[size - 1 - i]![8] ??= false;
  }
  modules[size - 8]![8] = true;
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        modules[i]![size - 11 + j] ??= false;
        modules[size - 11 + j]![i] ??= false;
      }
    }
  }
}

function maskFn(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function placeData(modules: (boolean | null)[][], data: number[]): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = data.length * 8;
  let direction = -1;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let count = 0; count < size; count += 1) {
      const row = direction < 0 ? size - 1 - count : count;
      for (let c = 0; c < 2; c += 1) {
        const cc = col - c;
        if (modules[row]![cc] !== null) continue;
        const bit =
          bitIndex < totalBits
            ? ((data[bitIndex >> 3]! >>> (7 - (bitIndex & 7))) & 1) === 1
            : false;
        modules[row]![cc] = bit;
        bitIndex += 1;
      }
    }
    direction = -direction;
  }
}

function applyMask(modules: (boolean | null)[][], mask: number): boolean[][] {
  const size = modules.length;
  const out: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const dark = modules[r]![c] === true;
      out[r]![c] = maskFn(mask, r, c) ? !dark : dark;
    }
  }
  // Restore function patterns from the reserved null→boolean map before mask:
  // re-run from a clean build is simpler — caller passes already-reserved
  // modules; we only flip data modules. Rebuild by checking original nulls.
  return out;
}

function formatBits(mask: number): number {
  // ECC level M = 00, mask in low 3 bits; BCH(15,5)
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if (((rem >>> i) & 1) !== 0) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormat(modules: boolean[][], mask: number): void {
  const bits = formatBits(mask);
  const size = modules.length;
  const positions: Array<[number, number]> = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  for (let i = 0; i < 15; i += 1) {
    const bit = ((bits >>> (14 - i)) & 1) === 1;
    const [r, c] = positions[i]!;
    modules[r]![c] = bit;
  }
  const mirror: Array<[number, number]> = [
    [size - 1, 8],
    [size - 2, 8],
    [size - 3, 8],
    [size - 4, 8],
    [size - 5, 8],
    [size - 6, 8],
    [size - 7, 8],
    [8, size - 8],
    [8, size - 7],
    [8, size - 6],
    [8, size - 5],
    [8, size - 4],
    [8, size - 3],
    [8, size - 2],
    [8, size - 1],
  ];
  for (let i = 0; i < 15; i += 1) {
    const bit = ((bits >>> (14 - i)) & 1) === 1;
    const [r, c] = mirror[i]!;
    modules[r]![c] = bit;
  }
}

/**
 * Builds a quiet-zone SVG for the given text (typically an `otpauth://` URI).
 */
export function totpQrSvg(text: string, modulePx = 4): string {
  const payload = new TextEncoder().encode(text);
  const version = chooseVersion(payload.length);
  const size = moduleSize(version);
  const modules: (boolean | null)[][] = Array.from({ length: size }, () =>
    Array<boolean | null>(size).fill(null),
  );
  reservePatterns(modules, version);
  const data = encodeData(payload, version);
  // Work on a copy of reserved pattern flags
  const reserved = modules.map((row) => row.map((cell) => cell !== null));
  placeData(modules, data);

  const mask = 0;
  const masked: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const dark = modules[r]![c] === true;
      masked[r]![c] = reserved[r]![c] ? dark : maskFn(mask, r, c) ? !dark : dark;
    }
  }
  drawFormat(masked, mask);

  const quiet = 4;
  const dim = (size + quiet * 2) * modulePx;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" shape-rendering="crispEdges" role="img">`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
  ];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!masked[r]![c]) continue;
      const x = (c + quiet) * modulePx;
      const y = (r + quiet) * modulePx;
      parts.push(`<rect x="${x}" y="${y}" width="${modulePx}" height="${modulePx}" fill="#000"/>`);
    }
  }
  parts.push("</svg>");
  return parts.join("");
}

// Silence unused helper when mask scoring is skipped (fixed mask 0).
void applyMask;

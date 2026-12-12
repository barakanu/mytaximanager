/**
 * Contrast ratios for the design tokens, computed the way WCAG 2 defines them.
 *
 * The tokens are written in OKLCH, which no contrast checker reads, so a
 * palette change was judged by eye — and a reader in direct sunlight is the one
 * reader an eye at a desk cannot stand in for. This turns a token into the sRGB
 * a browser paints and measures it, so `lib/theme-contrast.test.ts` can hold
 * every pair a screen actually puts together to the floor.
 *
 * Test support, not application code: nothing the app ships measures a
 * colour. Pure: no DOM, no file system. The test reads `globals.css` and hands
 * the values in.
 */

/** Linear-light sRGB, each channel 0–1, with the alpha it was written with. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly alpha: number;
}

// Digit runs are bounded; no nested `*`/`+` that can backtrack into each other.
const OKLCH =
  /^oklch\(\s*(\d+(?:\.\d+)?)(%?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:deg)?(?:\s*\/\s*(\d+(?:\.\d+)?)(%?))?\s*\)$/i;
const HEX = /^#([0-9a-f]{6})$/i;

/** Parses `oklch(L C h [/ a])` or `#rrggbb` into linear sRGB, clipped to the gamut. */
export function parseColor(value: string): Rgba {
  const text = value.trim();
  const hex = HEX.exec(text);
  if (hex) {
    const channel = (offset: number) =>
      toLinear(Number.parseInt(hex[1]!.slice(offset, offset + 2), 16) / 255);
    return { r: channel(0), g: channel(2), b: channel(4), alpha: 1 };
  }

  const match = OKLCH.exec(text);
  if (!match) throw new Error(`Not a colour this check reads: ${value}`);
  const lightness = Number(match[1]) / (match[2] ? 100 : 1);
  const chroma = Number(match[3]);
  const hue = (Number(match[4]) * Math.PI) / 180;
  const alpha = match[5] === undefined ? 1 : Number(match[5]) / (match[6] ? 100 : 1);

  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;

  return {
    r: clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    alpha,
  };
}

/**
 * A translucent colour laid over an opaque one, as the browser paints it.
 *
 * Blended in gamma-encoded sRGB, which is what an `oklch(… / 0.14)` background
 * over a surface comes to on screen.
 */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (upper: number, lower: number) =>
    toLinear(top.alpha * toGamma(upper) + (1 - top.alpha) * toGamma(lower));
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), alpha: 1 };
}

function relativeLuminance(color: Rgba): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

/** The WCAG ratio, from 1 to 21, whichever of the two is lighter. */
export function contrastRatio(first: Rgba, second: Rgba): number {
  const [light, dark] = [relativeLuminance(first), relativeLuminance(second)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/**
 * The `--color-*` declarations inside the first block that follows `selector`.
 *
 * Deliberately small: it reads the one stylesheet this application writes, in
 * the shape it is written, and fails loudly when that shape changes.
 */
export function tokensIn(stylesheet: string, selector: string): Record<string, string> {
  // Comments first: one that quotes a selector must not be taken for its block.
  const css = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`No block for ${selector}`);
  const open = css.indexOf("{", start);
  let depth = 0;
  let end = open;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") depth -= 1;
    if (depth === 0) {
      end = index;
      break;
    }
  }
  const body = css.slice(open + 1, end);
  const tokens: Record<string, string> = {};
  for (const line of body.split(";")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const property = line.slice(0, colon).trim();
    if (!property.startsWith("--color-")) continue;
    const name = property.slice("--color-".length);
    if (!/^[a-z0-9-]+$/.test(name)) continue;
    tokens[name] = line.slice(colon + 1).trim();
  }
  return tokens;
}

function clip(channel: number): number {
  return Math.min(1, Math.max(0, channel));
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function toGamma(channel: number): number {
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;
}

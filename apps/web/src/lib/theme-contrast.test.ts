import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SERIES } from "@/components/chart/tokens";
import { contrastRatio, over, parseColor, tokensIn } from "@/test/contrast";
import { THEME_COLOR } from "./theme";

/**
 * Both palettes, measured.
 *
 * Every pair below is one a screen actually draws: body text on a card, a
 * status tone on its own wash, the ring around a field, a chart bar on its
 * card. WCAG AA asks 4.5:1 of text and 3:1 of the boundaries and marks a
 * control is found by; the sun asks at least that.
 */

const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");

const DARK = tokensIn(css, "@theme");
const LIGHT = tokensIn(css, ':root[data-theme="light"]');
const LIGHT_BY_SYSTEM = tokensIn(css, "@media (prefers-color-scheme: light)");

const TEXT = 4.5;
const MARK = 3;

type Palette = Record<string, string>;

function ratio(palette: Palette, foreground: string, background: string): number {
  return contrastRatio(color(palette, foreground), color(palette, background));
}

function color(palette: Palette, token: string) {
  const value = palette[token];
  if (!value) throw new Error(`No --color-${token} in this palette`);
  return parseColor(value);
}

/** Pairs as `[foreground, background, floor]`; a wash is laid over its surface first. */
function pairs(): [string, string, number][] {
  const list: [string, string, number][] = [];
  for (const surface of ["surface-0", "surface-1", "surface-2", "surface-3"]) {
    list.push(["ink", surface, TEXT], ["ink-muted", surface, TEXT]);
    list.push(["line-strong", surface, MARK]);
  }
  for (const surface of ["surface-0", "surface-1", "surface-2"]) {
    list.push(["ink-faint", surface, TEXT]);
    for (const tone of ["accent", "accent-strong", "positive", "warning", "critical"]) {
      list.push([tone, surface, TEXT]);
    }
  }
  list.push(["accent-ink", "accent", TEXT], ["accent-ink", "accent-strong", TEXT]);
  // A held button: the quiet ink on the pressed surface (`disabled:` in
  // `ui/button.tsx`), still read as words in the sun.
  list.push(["ink-faint", "surface-3", MARK]);
  // The danger button's only boundary is its ring, at full strength.
  list.push(["critical", "surface-1", MARK]);
  return list;
}

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
])("the %s palette", (_name, palette) => {
  it.each(pairs())("%s on %s clears %s:1", (foreground, background, floor) => {
    expect(ratio(palette, foreground, background)).toBeGreaterThanOrEqual(floor);
  });

  it.each([
    ["accent-strong", "accent-soft"],
    ["positive", "positive-soft"],
    ["warning", "warning-soft"],
    ["critical", "critical-soft"],
  ])("%s reads on %s, over the page and over a card", (text, wash) => {
    for (const surface of ["surface-0", "surface-1"]) {
      const ground = over(color(palette, wash), color(palette, surface));
      expect(contrastRatio(color(palette, text), ground)).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it.each([["ink"], ["ink-muted"], ["ink-faint"], ["positive"], ["warning"], ["critical"]])(
    "%s reads on the neutral fills, over the page and over a panel",
    (text) => {
      for (const fill of ["fill", "fill-strong"]) {
        for (const surface of ["surface-0", "surface-1"]) {
          const ground = over(color(palette, fill), color(palette, surface));
          expect(contrastRatio(color(palette, text), ground)).toBeGreaterThanOrEqual(TEXT);
        }
      }
    },
  );

  it("draws each place's icon at 3:1 on the page, on a card, and on its wash", () => {
    for (const place of ["place-day", "place-money", "place-fleet", "place-reports"]) {
      for (const surface of ["surface-0", "surface-1"]) {
        expect(ratio(palette, place, surface)).toBeGreaterThanOrEqual(MARK);
        const ground = over(color(palette, `${place}-soft`), color(palette, surface));
        expect(contrastRatio(color(palette, place), ground)).toBeGreaterThanOrEqual(MARK);
        expect(contrastRatio(color(palette, "ink"), ground)).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });

  it("draws every chart series at 3:1 on the card it sits on, and on a bar's track", () => {
    for (const series of Object.values(SERIES)) {
      for (const ground of ["surface-1", "surface-2"]) {
        expect(contrastRatio(parseColor(series), color(palette, ground))).toBeGreaterThanOrEqual(
          MARK,
        );
      }
    }
  });
});

/**
 * Every source file under `src`, for the check below. Read from disk rather
 * than imported: what is measured is the class a component writes.
 */
function sourceFiles(directory: URL): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) return sourceFiles(url);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [fileURLToPath(url)] : [];
  });
}

describe("the inks as the screens use them", () => {
  it("never fade a text ink below the floor the pairs above measure", () => {
    // `text-ink-faint/60` is ink-faint laid over its ground at 60 %: a colour
    // no pair above holds to anything. A quieter mark is `line-strong` (3:1);
    // quieter text does not exist.
    const faded = sourceFiles(new URL("../", import.meta.url)).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\btext-ink(?:-muted|-faint)?\/\d+/g)].map(
        (match) => `${file.slice(file.indexOf("/src/"))}: ${match[0]}`,
      ),
    );
    expect(faded).toEqual([]);
  });
});

/** Every match of `pattern` in the sources, as "file: match", outside the files allowed it. */
function usesOf(pattern: RegExp, allowed: readonly string[] = []): string[] {
  return sourceFiles(new URL("../", import.meta.url)).flatMap((file) => {
    const path = file.slice(file.indexOf("/src/") + 1);
    if (allowed.includes(path)) return [];
    return [...readFileSync(file, "utf8").matchAll(pattern)].map((match) => `${path}: ${match[0]}`);
  });
}

describe("the scale the screens are set on", () => {
  // `globals.css` clears Tailwind's own sizes, weights and radii and names six,
  // three and three. A class outside them is either drawn at a size between
  // two steps or, for a cleared name, silently not drawn at all.
  it("sets text at one of the six sizes", () => {
    expect(usesOf(/\btext-\[\d[\d.]*(?:rem|px|em)\]/g)).toEqual([]);
  });

  it("sets text at one of the three weights", () => {
    expect(usesOf(/\bfont-(?:thin|extralight|light|bold|extrabold|black)\b/g)).toEqual([]);
  });

  it("rounds a corner at one of the three radii", () => {
    expect(
      usesOf(/\brounded(?:-[trbl]{1,2})?-(?:\[(?!inherit\])[^\]]*\]|sm|md|lg|xl|2xl|3xl)\b/g),
    ).toEqual([]);
  });
});

describe("the accent", () => {
  it("is the primary action's, and the skip link's that stands in for it", () => {
    // Focus rings (`ring-accent`, `outline-accent`) are the keyboard's place,
    // not a colour on the page, and stay everywhere.
    expect(
      usesOf(/\b(?:bg|text|border|fill|stroke|decoration)-accent(?:-[a-z]+)?\b/g, [
        "src/components/ui/button.tsx",
        "src/app/(app)/layout.tsx",
      ]),
    ).toEqual([]);
  });
});

describe("the browser's own bars", () => {
  it("take the colour of each palette's page", () => {
    expect(contrastRatio(parseColor(THEME_COLOR.light), color(LIGHT, "surface-0"))).toBeLessThan(
      1.02,
    );
    expect(contrastRatio(parseColor(THEME_COLOR.dark), color(DARK, "surface-0"))).toBeLessThan(
      1.02,
    );
  });
});

describe("the installed mark", () => {
  it("is the cab-yellow disc with the charcoal motorcycle, not a leftover violet", () => {
    const mark = readFileSync(fileURLToPath(new URL("../app/icon.svg", import.meta.url)), "utf8");
    expect(mark).toContain('fill="#ebc751"');
    expect(mark).toContain('stroke="#221906"');
    expect(mark).not.toMatch(/#622c91/i);
  });
});

describe("the two palettes", () => {
  it("define the same colours", () => {
    expect(Object.keys(LIGHT).sort()).toEqual(Object.keys(DARK).sort());
  });

  it("spell the light palette the same way for a chosen theme and a system one", () => {
    expect(LIGHT_BY_SYSTEM).toEqual(LIGHT);
  });
});

describe("reading a colour", () => {
  it("agrees with the sRGB values it was checked against", () => {
    expect(contrastRatio(parseColor("#000000"), parseColor("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrastRatio(parseColor("oklch(1 0 0)"), parseColor("#ffffff"))).toBeCloseTo(1, 3);
    // The dark page, #201c15, as the status bar writes it.
    expect(contrastRatio(parseColor("oklch(0.23 0.014 85)"), parseColor("#201c15"))).toBeLessThan(
      1.02,
    );
  });

  it("lays a wash over its ground", () => {
    const half = over(parseColor("oklch(0 0 0 / 0.5)"), parseColor("#ffffff"));
    expect(contrastRatio(half, parseColor("#ffffff"))).toBeGreaterThan(3);
  });
});

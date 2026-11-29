import { describe, expect, it } from "vitest";
import { SOFT_SURFACE, toneIcon, type ClaimTone } from "./tones";

const CLAIMS: readonly ClaimTone[] = ["positive", "warning", "critical", "info"];

describe("tones", () => {
  it("draws every tone on a surface with its own ink", () => {
    for (const [tone, classes] of Object.entries(SOFT_SURFACE)) {
      expect(classes, tone).toMatch(/\bbg-\S+/);
      expect(classes, tone).toMatch(/\btext-\S+/);
    }
  });

  it("never lets colour alone tell good news from a problem", () => {
    const glyphs = new Map(CLAIMS.map((tone) => [tone, toneIcon(tone)]));
    expect(glyphs.get("positive")).not.toBe(glyphs.get("critical"));
    expect(glyphs.get("positive")).not.toBe(glyphs.get("warning"));
    expect(glyphs.get("info")).not.toBe(glyphs.get("critical"));
  });
});

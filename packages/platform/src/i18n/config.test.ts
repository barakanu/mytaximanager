import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_LABELS,
  isSupportedLocale,
  localeFromAcceptLanguage,
  toSupportedLocale,
} from "./config";

describe("toSupportedLocale", () => {
  it("keeps a shipped locale", () => {
    expect(toSupportedLocale("fr")).toBe("fr");
    expect(toSupportedLocale("en")).toBe("en");
  });

  it("falls back when the value is missing or unknown", () => {
    expect(toSupportedLocale(null)).toBe(DEFAULT_LOCALE);
    expect(toSupportedLocale("de")).toBe(DEFAULT_LOCALE);
    expect(isSupportedLocale("en-GB")).toBe(false);
  });
});

describe("localeFromAcceptLanguage", () => {
  it("returns the first shipped language in preference order", () => {
    expect(localeFromAcceptLanguage("en-GB,en;q=0.9,fr;q=0.8")).toBe("en");
    expect(localeFromAcceptLanguage("fr-FR,fr;q=0.9")).toBe("fr");
  });

  it("ignores tags the app does not ship", () => {
    expect(localeFromAcceptLanguage("de-DE,de;q=0.9")).toBeNull();
    expect(localeFromAcceptLanguage(null)).toBeNull();
  });

  it("reads the weights rather than the order they were written in", () => {
    expect(localeFromAcceptLanguage("fr;q=0.2,en;q=0.9")).toBe("en");
    expect(localeFromAcceptLanguage(" fr-FR ; q=0.4 , en-GB ; Q=0.7 ")).toBe("en");
    expect(localeFromAcceptLanguage("de;q=1,fr;q=0.1,en;q=0.05")).toBe("fr");
  });

  it("gives a tie to the tag sent first, and a tag without a weight the full one", () => {
    expect(localeFromAcceptLanguage("en;q=0.5,fr;q=0.5")).toBe("en");
    expect(localeFromAcceptLanguage("fr;q=0.8,en")).toBe("en");
  });

  it("leaves out a refused tag and one whose weight cannot be read", () => {
    expect(localeFromAcceptLanguage("en;q=0,fr;q=0.1")).toBe("fr");
    expect(localeFromAcceptLanguage("en;q=0")).toBeNull();
    expect(localeFromAcceptLanguage("en;q=high,fr;q=0.3")).toBe("fr");
    expect(localeFromAcceptLanguage("en;q=2,fr;q=0.3")).toBe("fr");
  });
});

describe("LOCALE_LABELS", () => {
  it("names every shipped locale", () => {
    expect(Object.keys(LOCALE_LABELS)).toEqual([...LOCALES]);
  });
});

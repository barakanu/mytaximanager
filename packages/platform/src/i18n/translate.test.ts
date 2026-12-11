import { describe, expect, it } from "vitest";
import { createTranslator } from "./translate";

describe("createTranslator", () => {
  it("resolves a plain string in the recipient's locale", async () => {
    const t = await createTranslator("fr", "notifications");
    expect(t("weeklyDigestIntro")).toContain("bilan");
  });

  it("formats ICU plurals the catalogues ship", async () => {
    const t = await createTranslator("en", "notifications");
    expect(t("missingEntryBody", { count: 1 })).toMatch(/1 motorcycle/);
    expect(t("missingEntryBody", { count: 3 })).toMatch(/3 motorcycle/);
  });

  it("substitutes simple placeholders", async () => {
    const t = await createTranslator("en", "notifications");
    expect(t("weeklyDigestSubject", { range: "2026-01-01 → 2026-01-07" })).toContain(
      "2026-01-01 → 2026-01-07",
    );
  });

  it("refuses a key that is not in the catalogue, at compile time and at run time", async () => {
    const t = await createTranslator("fr", "notifications");
    // @ts-expect-error — the key is typed on the namespace, so this does not compile.
    expect(() => t("doesNotExist")).toThrow(/Missing message/);
  });
});

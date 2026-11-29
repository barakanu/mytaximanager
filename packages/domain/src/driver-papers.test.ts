import { describe, expect, it } from "vitest";
import {
  DRIVER_PAPER_KINDS,
  DriverPaperKind,
  expectedDriverPaperKindsOf,
  licenceOnFile,
} from "./driver-papers";

describe("the kinds", () => {
  it("are the four the schema's CHECK lists, in the order the screens offer them", () => {
    expect(DRIVER_PAPER_KINDS).toEqual(["LICENCE", "MEDICAL", "PROFESSIONAL", "OTHER"]);
  });
});

describe("the papers every driver must carry", () => {
  it("are known kinds, each once, in the screens' order", () => {
    expect(expectedDriverPaperKindsOf(["MEDICAL", "LICENCE", "LICENCE", "PASSPORT"])).toEqual([
      "LICENCE",
      "MEDICAL",
    ]);
  });
});

describe("licenceOnFile", () => {
  it("is whether a licence row speaks for the kind, dated or not", () => {
    expect(licenceOnFile([])).toBe(false);
    expect(licenceOnFile([{ kind: DriverPaperKind.MEDICAL }])).toBe(false);
    expect(licenceOnFile([{ kind: DriverPaperKind.LICENCE }])).toBe(true);
  });
});

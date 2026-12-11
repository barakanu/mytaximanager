import { describe, expect, it } from "vitest";
import {
  PAPER_KINDS,
  PAPER_STATUS_SEVERITY,
  PaperKind,
  currentPapers,
  paperCoverage,
  paperStatus,
} from "./papers";
import { toBusinessDay } from "./calendar/business-day";

const TODAY = toBusinessDay("2026-09-25");

describe("paperStatus", () => {
  it("is unknown without an expiry", () => {
    expect(paperStatus(null, TODAY)).toBe("UNKNOWN");
  });

  it("is expired the day after the term, and expiring on the last day", () => {
    expect(paperStatus(toBusinessDay("2026-09-24"), TODAY)).toBe("EXPIRED");
    expect(paperStatus(toBusinessDay("2026-09-25"), TODAY)).toBe("EXPIRING");
  });

  it("warns for thirty days by default, inclusive, and is valid beyond", () => {
    expect(paperStatus(toBusinessDay("2026-10-25"), TODAY)).toBe("EXPIRING");
    expect(paperStatus(toBusinessDay("2026-10-26"), TODAY)).toBe("VALID");
  });

  it("takes another warning window", () => {
    expect(paperStatus(toBusinessDay("2026-10-02"), TODAY, 7)).toBe("EXPIRING");
    expect(paperStatus(toBusinessDay("2026-10-03"), TODAY, 7)).toBe("VALID");
    expect(paperStatus(toBusinessDay("2026-09-26"), TODAY, 0)).toBe("VALID");
  });

  it("ranks an expired paper before an unknown one, and that before one expiring", () => {
    expect(PAPER_STATUS_SEVERITY.EXPIRED).toBeLessThan(PAPER_STATUS_SEVERITY.UNKNOWN);
    expect(PAPER_STATUS_SEVERITY.UNKNOWN).toBeLessThan(PAPER_STATUS_SEVERITY.EXPIRING);
    expect(PAPER_STATUS_SEVERITY.EXPIRING).toBeLessThan(PAPER_STATUS_SEVERITY.VALID);
  });
});

describe("currentPapers", () => {
  it("keeps the paper expiring last of each kind", () => {
    const current = currentPapers([
      { id: "a", kind: PaperKind.INSURANCE, expiresOn: toBusinessDay("2026-01-31") },
      { id: "b", kind: PaperKind.INSURANCE, expiresOn: toBusinessDay("2027-01-31") },
      { id: "c", kind: PaperKind.INSURANCE, expiresOn: toBusinessDay("2026-12-31") },
      { id: "d", kind: PaperKind.ROAD_TAX, expiresOn: toBusinessDay("2026-12-31") },
    ]);
    expect(current.get(PaperKind.INSURANCE)?.id).toBe("b");
    expect(current.get(PaperKind.ROAD_TAX)?.id).toBe("d");
    expect(current.has(PaperKind.REGISTRATION)).toBe(false);
  });

  it("lets a dated paper outrank an undated one, whichever came first", () => {
    const undatedFirst = currentPapers([
      { id: "old", kind: PaperKind.INSURANCE, expiresOn: null },
      { id: "new", kind: PaperKind.INSURANCE, expiresOn: toBusinessDay("2026-01-31") },
    ]);
    expect(undatedFirst.get(PaperKind.INSURANCE)?.id).toBe("new");

    const datedFirst = currentPapers([
      { id: "new", kind: PaperKind.INSURANCE, expiresOn: toBusinessDay("2026-01-31") },
      { id: "old", kind: PaperKind.INSURANCE, expiresOn: null },
    ]);
    expect(datedFirst.get(PaperKind.INSURANCE)?.id).toBe("new");
  });

  it("keeps the first undated paper when none of a kind is dated", () => {
    const current = currentPapers([
      { id: "first", kind: PaperKind.REGISTRATION, expiresOn: null },
      { id: "second", kind: PaperKind.REGISTRATION, expiresOn: null },
    ]);
    expect(current.get(PaperKind.REGISTRATION)?.id).toBe("first");
  });

  it("is empty for no papers", () => {
    expect(currentPapers([]).size).toBe(0);
  });
});

describe("the kinds", () => {
  it("are the five the schema's CHECK lists, in the order the screens offer them", () => {
    expect(PAPER_KINDS).toEqual(["INSURANCE", "REGISTRATION", "INSPECTION", "ROAD_TAX", "OTHER"]);
  });
});

describe("paperCoverage", () => {
  it("reads each held kind, and an expected kind with none as unknown", () => {
    const states = paperCoverage(
      [
        {
          id: "a",
          kind: PaperKind.INSURANCE,
          expiresOn: toBusinessDay("2026-10-26"),
          label: null,
        },
      ],
      PAPER_KINDS,
      [PaperKind.INSURANCE, PaperKind.REGISTRATION],
      TODAY,
      30,
    );
    expect(states).toEqual([
      {
        kind: "INSURANCE",
        status: "VALID",
        expiresOn: toBusinessDay("2026-10-26"),
        paperId: "a",
        label: null,
      },
      {
        kind: "REGISTRATION",
        status: "UNKNOWN",
        expiresOn: null,
        paperId: null,
        label: null,
      },
    ]);
  });
});

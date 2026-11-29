import { describe, expect, it } from "vitest";
import {
  correctDriverInputSchema,
  correctMotorcycleInputSchema,
  correctPaperInputSchema,
  correctDriverPaperInputSchema,
  driverInputSchema,
  driverPaperInputSchema,
  endAssignmentInputSchema,
  motorcycleInputSchema,
  newDriverInputSchema,
  newMotorcycleInputSchema,
  paperInputSchema,
  replacementInputSchema,
} from "./fleet";
import { fieldMessageKeys } from "./primitives";
import { MOTORCYCLE, MUTATION } from "../test/ids";

describe("motorcycleInputSchema", () => {
  const base = {
    number: 1,
    make: "EZE",
    acquiredOn: "2026-01-02",
    purchasePrice: 500_000,
    dailyTarget: 6000,
    maintenanceShare: 1000,
  };

  it("refuses a maintenance share that meets the daily target", () => {
    const parsed = motorcycleInputSchema.safeParse({
      ...base,
      maintenanceShare: 6000,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses putting a motorcycle into service before it was acquired", () => {
    const parsed = motorcycleInputSchema.safeParse({
      ...base,
      enteredServiceOn: "2025-12-01",
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a motorcycle that left the fleet before it was bought", () => {
    const parsed = motorcycleInputSchema.safeParse({
      ...base,
      leftServiceOn: "2025-12-01",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).leftServiceOn).toBe("validation.exitBeforeAcquisition");
    }
  });

  it("refuses marking a motorcycle sold without an exit date", () => {
    const parsed = motorcycleInputSchema.safeParse({
      ...base,
      status: "SOLD",
      enteredServiceOn: "2026-01-05",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("driverInputSchema", () => {
  const driver = { name: "Rider", joinedOn: "2026-01-01" };

  it("asks for a leaving date from a driver marked as gone", () => {
    const parsed = driverInputSchema.safeParse({ ...driver, status: "LEFT" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).leftOn).toBe("common.requiredField");
    }
    expect(
      driverInputSchema.safeParse({ ...driver, status: "LEFT", leftOn: "2026-09-01" }).success,
    ).toBe(true);
  });

  it("refuses a leaving date before the joining date", () => {
    expect(
      driverInputSchema.safeParse({ ...driver, status: "LEFT", leftOn: "2025-12-31" }).success,
    ).toBe(false);
  });
});

describe("endAssignmentInputSchema", () => {
  it("needs an assignment id, a day, and a reason", () => {
    expect(
      endAssignmentInputSchema.safeParse({
        id: MUTATION,
        endsOn: "2026-09-01",
        reason: "handover ended",
      }).success,
    ).toBe(true);
    expect(endAssignmentInputSchema.safeParse({ id: MUTATION, endsOn: "2026-09-01" }).success).toBe(
      false,
    );
    expect(
      endAssignmentInputSchema.safeParse({
        id: "x",
        endsOn: "2026-09-01",
        reason: "handover ended",
      }).success,
    ).toBe(false);
  });
});

describe("paperInputSchema", () => {
  const base = { motorcycleId: MOTORCYCLE, kind: "INSURANCE" };

  it("accepts a paper with no dates at all, and one with its term in order", () => {
    expect(paperInputSchema.safeParse(base).success).toBe(true);
    const dated = paperInputSchema.safeParse({
      ...base,
      issuedOn: "2026-01-02",
      expiresOn: "2027-01-01",
      reference: "POL-1",
    });
    expect(dated.success).toBe(true);
  });

  it("refuses a term that ends before it starts, on the expiry field", () => {
    const parsed = paperInputSchema.safeParse({
      ...base,
      issuedOn: "2026-06-01",
      expiresOn: "2026-05-31",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).expiresOn).toBe("validation.expiryBeforeIssue");
    }
  });

  it("requires a label for a paper of no named kind, and for that kind only", () => {
    const unlabelled = paperInputSchema.safeParse({ ...base, kind: "OTHER" });
    expect(unlabelled.success).toBe(false);
    if (!unlabelled.success) {
      expect(fieldMessageKeys(unlabelled.error).label).toBe("paper.labelRequired");
    }
    expect(paperInputSchema.safeParse({ ...base, kind: "OTHER", label: "Permis" }).success).toBe(
      true,
    );
    expect(paperInputSchema.safeParse({ ...base, label: null }).success).toBe(true);
  });

  it("refuses a kind the fleet does not know", () => {
    expect(paperInputSchema.safeParse({ ...base, kind: "LICENCE" }).success).toBe(false);
  });
});

describe("driverPaperInputSchema", () => {
  const base = { driverId: MUTATION, kind: "LICENCE" };

  it("accepts a paper with no dates at all, and one with its term in order", () => {
    expect(driverPaperInputSchema.safeParse(base).success).toBe(true);
    expect(
      driverPaperInputSchema.safeParse({
        ...base,
        issuedOn: "2026-01-02",
        expiresOn: "2027-01-01",
        reference: "P-1",
      }).success,
    ).toBe(true);
  });

  it("requires a label for a paper of no named kind", () => {
    const parsed = driverPaperInputSchema.safeParse({ ...base, kind: "OTHER" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).label).toBe("paper.labelRequired");
    }
  });

  it("refuses a kind a motorcycle carries", () => {
    expect(driverPaperInputSchema.safeParse({ ...base, kind: "INSURANCE" }).success).toBe(false);
  });
});

describe("who rides what", () => {
  const ride = {
    motorcycleId: MOTORCYCLE,
    driverId: MUTATION,
    startsOn: "2026-09-07",
  };

  it("takes a motorcycle over from a day, and asks why the roster changes", () => {
    const parsed = replacementInputSchema.safeParse({ ...ride, notes: null, reason: " Handover " });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.reason).toBe("Handover");

    const unexplained = replacementInputSchema.safeParse({ ...ride, reason: null });
    expect(unexplained.error && fieldMessageKeys(unexplained.error)).toEqual({
      reason: "common.requiredField",
    });
    const undated = replacementInputSchema.safeParse({ ...ride, startsOn: "", reason: "x" });
    expect(undated.error && fieldMessageKeys(undated.error)).toEqual({
      startsOn: "validation.dateFormat",
    });
  });
});

describe("a correction of master data", () => {
  const motorcycle = {
    number: 1,
    make: "EZE",
    acquiredOn: "2026-01-02",
    purchasePrice: 500_000,
    dailyTarget: 6000,
    maintenanceShare: 1000,
  };
  const driver = { name: "Ada Lovelace", joinedOn: "2026-01-02" };
  const paper = { motorcycleId: MOTORCYCLE, kind: "INSURANCE" };
  const driverPaper = { driverId: MUTATION, kind: "LICENCE" };

  it.each([
    ["a motorcycle", correctMotorcycleInputSchema, motorcycle],
    ["a driver", correctDriverInputSchema, driver],
    ["a paper", correctPaperInputSchema, paper],
    ["a driver paper", correctDriverPaperInputSchema, driverPaper],
  ] as const)("of %s says why, on the reason field", (_, schema, fields) => {
    for (const reason of [null, "   "]) {
      const parsed = schema.safeParse({ ...fields, id: MUTATION, reason });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(fieldMessageKeys(parsed.error)).toEqual({ reason: "common.requiredField" });
      }
    }
    expect(schema.safeParse({ ...fields, id: MUTATION, reason: "typo" }).success).toBe(true);
  });

  it("keeps the rules of the record it corrects", () => {
    const parsed = correctMotorcycleInputSchema.safeParse({
      ...motorcycle,
      maintenanceShare: 6000,
      id: MUTATION,
      reason: "typo",
    });
    expect(parsed.success).toBe(false);
  });

  it("names the record it corrects by an id", () => {
    const parsed = correctDriverInputSchema.safeParse({ ...driver, id: "42", reason: "typo" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(Object.keys(fieldMessageKeys(parsed.error))).toEqual(["id"]);
  });

  it("is not asked of a record being added, which may name who rides it", () => {
    expect(newMotorcycleInputSchema.safeParse({ ...motorcycle, riderId: null }).success).toBe(true);
    expect(newMotorcycleInputSchema.safeParse({ ...motorcycle, riderId: MOTORCYCLE }).success).toBe(
      true,
    );
    expect(newDriverInputSchema.safeParse({ ...driver, motorcycleId: MOTORCYCLE }).success).toBe(
      true,
    );
    const garbled = newDriverInputSchema.safeParse({ ...driver, motorcycleId: "42" });
    expect(garbled.success).toBe(false);
    if (!garbled.success) {
      expect(fieldMessageKeys(garbled.error)).toEqual({ motorcycleId: "errors.INVALID_INPUT" });
    }
  });
});

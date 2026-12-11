import { describe, expect, it } from "vitest";
import { backupRetentionDays, legalTextsReviewed } from "./legal-texts";

describe("legalTextsReviewed", () => {
  it("is false until the operator says so: the pages then carry the template notice", () => {
    expect(legalTextsReviewed({})).toBe(false);
    expect(legalTextsReviewed({ MTM_LEGAL_TEXTS_REVIEWED: "" })).toBe(false);
    expect(legalTextsReviewed({ MTM_LEGAL_TEXTS_REVIEWED: "  " })).toBe(false);
  });

  it("is true for 1 and for nothing else", () => {
    expect(legalTextsReviewed({ MTM_LEGAL_TEXTS_REVIEWED: "1" })).toBe(true);
    expect(legalTextsReviewed({ MTM_LEGAL_TEXTS_REVIEWED: " 1 " })).toBe(true);
  });

  it("refuses a value that could be read either way, naming the variable", () => {
    for (const value of ["0", "true", "yes", "false", "reviewed"]) {
      expect(() => legalTextsReviewed({ MTM_LEGAL_TEXTS_REVIEWED: value })).toThrow(
        /MTM_LEGAL_TEXTS_REVIEWED/,
      );
    }
  });
});

describe("backupRetentionDays", () => {
  it("is the backup service's default until the operator sets another", () => {
    expect(backupRetentionDays({})).toBe(14);
    expect(backupRetentionDays({ BACKUP_RETENTION_DAYS: "" })).toBe(14);
    expect(backupRetentionDays({ BACKUP_RETENTION_DAYS: "30" })).toBe(30);
    expect(backupRetentionDays({ BACKUP_RETENTION_DAYS: " 7 " })).toBe(7);
  });

  it("refuses what the backup service refuses, naming the variable", () => {
    for (const value of ["0", "-3", "1.5", "two weeks", "14d"]) {
      expect(() => backupRetentionDays({ BACKUP_RETENTION_DAYS: value })).toThrow(
        /BACKUP_RETENTION_DAYS/,
      );
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  CREDENTIAL_ADMISSION_BURST,
  CREDENTIAL_ADMISSION_PER_SECOND,
  admitCredentialCheck,
  exhaustCredentialAdmissionForTests,
  rebirthCredentialAdmissionForTests,
  resetCredentialAdmissionForTests,
} from "./admission";

describe("admitCredentialCheck", () => {
  it("is born full, without treating the epoch as time already passed", () => {
    rebirthCredentialAdmissionForTests();
    expect(admitCredentialCheck(0)).toBe(true);
  });

  it("allows a burst and then refills by the second", () => {
    resetCredentialAdmissionForTests(0);
    for (let index = 0; index < CREDENTIAL_ADMISSION_BURST; index += 1) {
      expect(admitCredentialCheck(0)).toBe(true);
    }
    expect(admitCredentialCheck(0)).toBe(false);

    // A tenth of a second refills less than one check.
    expect(admitCredentialCheck(100)).toBe(false);
    expect(admitCredentialCheck(1000)).toBe(true);
    for (let index = 0; index < CREDENTIAL_ADMISSION_PER_SECOND - 1; index += 1) {
      expect(admitCredentialCheck(1000)).toBe(true);
    }
    expect(admitCredentialCheck(1000)).toBe(false);
  });

  it("does not refill past the burst, and an exhausted bucket refuses until time passes", () => {
    resetCredentialAdmissionForTests(5_000);
    expect(admitCredentialCheck(5_000)).toBe(true);
    // A clock that steps backwards does not mint tokens.
    expect(admitCredentialCheck(4_000)).toBe(true);

    exhaustCredentialAdmissionForTests(6_000);
    expect(admitCredentialCheck(6_000)).toBe(false);
    expect(admitCredentialCheck(6_000 + 1000)).toBe(true);
  });
});

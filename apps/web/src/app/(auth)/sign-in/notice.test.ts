import { describe, expect, it } from "vitest";
import { signInNotice } from "./notice";

describe("signInNotice", () => {
  it("words each notice the application links to", () => {
    expect(signInNotice("signedOut")).toEqual({ messageKey: "signedOut", tone: "positive" });
    expect(signInNotice("passwordChanged")).toEqual({
      messageKey: "passwordChanged",
      tone: "positive",
    });
    expect(signInNotice("everywhere")).toEqual({
      messageKey: "signedOutEverywhere",
      tone: "positive",
    });
    expect(signInNotice(["everywhere", "signedOut"])?.messageKey).toBe("signedOutEverywhere");
  });

  it("warns, rather than reassures, a device that lost its code", () => {
    expect(signInNotice("pinLockedOut")).toEqual({ messageKey: "pinLockedOut", tone: "warning" });
  });

  it("ignores anything else, including names every object inherits", () => {
    for (const requested of [
      undefined,
      "",
      "unknown",
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(signInNotice(requested)).toBeNull();
    }
  });
});

import { describe, expect, it } from "vitest";
import { refusalError, refused } from "../../src/identity/credential-check";

/**
 * A refusal raised by a write that asked for the password on the way keeps
 * what it means to the device or the form reading it: later (429, 503), or
 * wrong (422).
 */
describe("refusalError", () => {
  it.each([
    ["auth.tooManyAttempts", 429, { minutes: 12 }],
    ["auth.busy", 503, undefined],
    ["auth.currentPasswordIncorrect", 422, undefined],
  ] as const)("raises %s as a %i", (messageKey, status, params) => {
    const error = refusalError(refused(messageKey, params ? { params } : {}));
    expect(error).toMatchObject({ status, messageKey });
    expect(error.params).toEqual(params);
  });
});

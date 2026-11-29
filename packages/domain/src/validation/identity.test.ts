import { describe, expect, it } from "vitest";
import {
  accountInputSchema,
  erasureInputSchema,
  localeChoiceSchema,
  passwordChangeSchema,
  pinSchema,
  pinSetupSchema,
  signInSchema,
  usernameSchema,
} from "./identity";
import { fieldMessageKeys } from "./primitives";
import { MUTATION } from "../test/ids";

describe("credentials", () => {
  it("lowercases the sign-in identifier", () => {
    expect(signInSchema.parse({ identifier: "Lovelace", password: "x" }).identifier).toBe(
      "lovelace",
    );
  });

  it("refuses a sign-in password longer than any that can be set", () => {
    expect(
      signInSchema.safeParse({ identifier: "lovelace", password: "x".repeat(200) }).success,
    ).toBe(true);
    expect(
      signInSchema.safeParse({ identifier: "lovelace", password: "x".repeat(201) }).success,
    ).toBe(false);
  });

  it("accepts a narrow username", () => {
    expect(usernameSchema.safeParse("ada.lovelace").success).toBe(true);
    expect(usernameSchema.safeParse("ada_lovelace!").success).toBe(false);
  });

  it("refuses a trivial unlock code", () => {
    expect(pinSchema.safeParse({ pin: "0000" }).success).toBe(false);
    expect(pinSchema.safeParse({ pin: "1357" }).success).toBe(true);
  });

  it("requires the unlock confirmation to match", () => {
    const parsed = pinSetupSchema.safeParse({
      pin: "1357",
      confirmation: "2468",
    });
    expect(parsed.success).toBe(false);
    expect(pinSetupSchema.safeParse({ pin: "1357", confirmation: "1357" }).success).toBe(true);
  });

  it("refuses a new password that is the current one", () => {
    // A temporary password "changed" to itself would lift the obligation to
    // choose one while keeping a password somebody else has seen.
    const parsed = passwordChangeSchema.safeParse({
      current: "temporary-4821-abcd",
      next: "temporary-4821-abcd",
      confirmation: "temporary-4821-abcd",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      next: "validation.passwordUnchanged",
    });

    expect(
      passwordChangeSchema.safeParse({
        current: "temporary-4821-abcd",
        next: "azertyuiop",
        confirmation: "azertyuiop",
      }).success,
    ).toBe(false);

    expect(
      passwordChangeSchema.safeParse({
        current: "temporary-4821-abcd",
        next: "a-password-of-my-own",
        confirmation: "a-password-of-my-own",
      }).success,
    ).toBe(true);
  });

  const account = accountInputSchema(["fr", "en"]);

  it("requires a handle or an address on a new account", () => {
    const parsed = account.safeParse({
      name: "Test",
      role: "PARTNER",
      password: "long-enough-password",
      locale: "fr",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a partner account with only a handle", () => {
    expect(
      account.safeParse({
        name: "Test partner",
        role: "PARTNER",
        username: "hopper",
        password: "long-enough-password",
        locale: "fr",
      }).success,
    ).toBe(true);
    expect(
      account.safeParse({
        name: "Test partner",
        role: "PARTNER",
        username: "hopper",
        password: "hopper-hopper",
        locale: "fr",
      }).success,
    ).toBe(false);
  });

  it("opens an account only in a language the application ships", () => {
    const opened = {
      name: "Test partner",
      role: "PARTNER",
      username: "hopper",
      password: "long-enough-password",
    };
    for (const locale of ["de", "EN", ""]) {
      const parsed = account.safeParse({ ...opened, locale });
      expect(parsed.success).toBe(false);
      expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
        locale: "errors.INVALID_INPUT",
      });
    }
  });
});

describe("erasureInputSchema", () => {
  it("erases nothing until the acknowledgement is ticked", () => {
    const parsed = erasureInputSchema.safeParse({ id: MUTATION, acknowledged: false });
    expect(parsed.success).toBe(false);
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      acknowledged: "common.requiredField",
    });
    expect(erasureInputSchema.safeParse({ id: MUTATION, acknowledged: true }).success).toBe(true);
  });
});

describe("localeChoiceSchema", () => {
  const choice = localeChoiceSchema(["fr", "en"]);

  it("takes a language the application ships, and nothing else", () => {
    expect(choice.parse({ locale: "en" })).toEqual({ locale: "en" });
    for (const locale of ["de", "", null, "EN"]) {
      const parsed = choice.safeParse({ locale });
      expect(parsed.success).toBe(false);
      expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
        locale: "errors.INVALID_INPUT",
      });
    }
  });
});

import { describe, expect, it, vi } from "vitest";
import { AppError } from "@mtm/domain/errors";
import * as security from "@mtm/platform/security";
import { assertPasswordMayBeStored } from "./password-policy";

vi.mock("@mtm/platform/security", async () => {
  const actual = await vi.importActual<typeof security>("@mtm/platform/security");
  return {
    ...actual,
    passwordIsBreached: vi.fn(),
  };
});

describe("assertPasswordMayBeStored", () => {
  it("refuses a guessable password before calling the corpus", async () => {
    await expect(assertPasswordMayBeStored("password1234", [])).rejects.toMatchObject({
      messageKey: "validation.passwordGuessable",
    });
    expect(security.passwordIsBreached).not.toHaveBeenCalled();
  });

  it("refuses a password the corpus already holds", async () => {
    vi.mocked(security.passwordIsBreached).mockResolvedValueOnce(true);
    await expect(assertPasswordMayBeStored("a-unique-enough-passphrase", [])).rejects.toMatchObject(
      { messageKey: "validation.passwordBreached" },
    );
  });

  it("fails closed when the corpus cannot be reached", async () => {
    vi.mocked(security.passwordIsBreached).mockRejectedValueOnce(
      new security.BreachedPasswordCheckFailed(new Error("offline")),
    );
    const error = await assertPasswordMayBeStored("a-unique-enough-passphrase", []).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      messageKey: "validation.passwordBreachCheckFailed",
      status: 503,
    });
  });

  it("accepts a password the corpus has never seen", async () => {
    vi.mocked(security.passwordIsBreached).mockResolvedValueOnce(false);
    await expect(
      assertPasswordMayBeStored("a-unique-enough-passphrase", []),
    ).resolves.toBeUndefined();
  });
});

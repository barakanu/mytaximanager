import { describe, expect, it } from "vitest";
import { Role } from "@mtm/domain";
import { accountBadgeKind, accountOwesSecondFactor, mfaGap } from "./account-badge";

const open = {
  erasedAt: null,
  isActive: true,
  mustChangePassword: false,
  temporaryPasswordExpiresAt: null,
  hasPasskey: false,
  hasTotp: false,
};

describe("accountOwesSecondFactor", () => {
  it("is always true", () => {
    expect(accountOwesSecondFactor(Role.PARTNER, false)).toBe(true);
    expect(accountOwesSecondFactor(Role.MANAGER, false)).toBe(true);
  });
});

describe("accountBadgeKind", () => {
  const now = Date.parse("2026-10-16T12:00:00.000Z");
  const opts = { renderedAt: now, secondFactorRequired: true as const };

  it("stays quiet for an ordinary account with a factor, and names the reader", () => {
    expect(accountBadgeKind({ ...open, hasPasskey: true }, opts)).toBe(null);
    expect(accountBadgeKind({ ...open, hasPasskey: true }, { ...opts, isSelf: true })).toBe("you");
  });

  it("marks a missing second factor on every open account", () => {
    expect(accountBadgeKind(open, opts)).toBe("mfaMissing");
    expect(accountBadgeKind({ ...open, hasPasskey: true }, opts)).toBe(null);
    expect(accountBadgeKind({ ...open, hasTotp: true }, opts)).toBe(null);
  });

  it("keeps a temporary password ahead of the missing factor", () => {
    expect(
      accountBadgeKind(
        { ...open, mustChangePassword: true, temporaryPasswordExpiresAt: new Date(now + 60_000) },
        opts,
      ),
    ).toBe("passwordChangePending");
  });
});

describe("mfaGap", () => {
  it("counts open accounts that hold no factor", () => {
    expect(
      mfaGap(
        [
          {
            isActive: true,
            erasedAt: null,
            hasPasskey: false,
            hasTotp: false,
            role: Role.MANAGER,
          },
          {
            isActive: true,
            erasedAt: null,
            hasPasskey: true,
            hasTotp: false,
            role: Role.PARTNER,
          },
          {
            isActive: true,
            erasedAt: null,
            hasPasskey: false,
            hasTotp: false,
            role: Role.PARTNER,
          },
          {
            isActive: false,
            erasedAt: null,
            hasPasskey: false,
            hasTotp: false,
            role: Role.MANAGER,
          },
        ],
        false,
      ),
    ).toEqual({ without: 2, accounts: 3 });
  });
});

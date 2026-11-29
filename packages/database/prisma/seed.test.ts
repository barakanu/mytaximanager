import { describe, expect, it } from "vitest";
import { Role, membersOf } from "@mtm/domain";
import { signInSchema, usernameSchema } from "@mtm/domain/validation";
import { SEED_ACCOUNTS } from "./accounts";

/**
 * Seeded accounts must be able to sign in.
 *
 * They could not, for a while: the addresses used a single-label domain, which
 * is not a valid email address, so the form refused them before any password
 * was checked. Nothing failed loudly — sign-in simply said the credentials were
 * wrong, for every account, forever.
 */
describe("seeded accounts", () => {
  for (const account of SEED_ACCOUNTS) {
    it(`${account.username} can be typed into the sign-in form`, () => {
      const parsed = signInSchema.safeParse({
        identifier: account.username,
        password: "whatever",
      });
      expect(parsed.success, "would be rejected before any password check").toBe(true);
    });

    it(`${account.username} is a well-formed handle`, () => {
      expect(usernameSchema.safeParse(account.username).success).toBe(true);
    });
  }

  it("has a unique identifier for every account", () => {
    const handles = SEED_ACCOUNTS.map((account) => account.username);
    expect(new Set(handles).size).toBe(handles.length);
  });

  it("covers every role, so the seed is usable end to end", () => {
    expect(new Set(SEED_ACCOUNTS.map((account) => account.role))).toEqual(new Set(membersOf(Role)));
  });

  it("never puts a real mailbox on a seeded account", () => {
    for (const account of SEED_ACCOUNTS) {
      expect(account.email === null || /\.(example|test|invalid|local)$/i.test(account.email)).toBe(
        true,
      );
    }
  });
});

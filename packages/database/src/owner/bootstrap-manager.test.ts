import { describe, expect, it } from "vitest";
import { BootstrapManagerRefused, bootstrapFirstManager } from "./bootstrap-manager";

/**
 * What can be refused before a connection is opened.
 *
 * The identifier rules are the domain's (`usernameSchema`, `emailSchema`), so
 * a handle the sign-in form would not accept cannot open an account either.
 */
describe("bootstrapFirstManager", () => {
  it("refuses an empty name before opening a connection", async () => {
    await expect(
      bootstrapFirstManager("postgresql://unused", { name: "  " }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
  });

  it("refuses when neither username nor email is given", async () => {
    await expect(
      bootstrapFirstManager("postgresql://unused", { name: "Ada" }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/username or an email/i) });
  });

  it("refuses a malformed username", async () => {
    await expect(
      bootstrapFirstManager("postgresql://unused", {
        name: "Ada",
        username: "Ada Lovelace!",
      }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
  });

  it("refuses a malformed email", async () => {
    await expect(
      bootstrapFirstManager("postgresql://unused", {
        name: "Ada",
        email: "not-an-address",
      }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
  });

  it("refuses an email whose domain has an empty label", async () => {
    await expect(
      bootstrapFirstManager("postgresql://unused", {
        name: "Ada",
        email: "ada@example..com",
      }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
  });

  it("rejects a hostile email shape", async () => {
    const hostile = `a@${"!.".repeat(500)}`;
    await expect(
      bootstrapFirstManager("postgresql://unused", { name: "Ada", email: hostile }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
  });

  // A locale is not checked here: the `locales` table says which ones the
  // application ships, and a name that is not in it is refused inside the
  // transaction (`bootstrap-manager.test.ts` in the services suite).
});

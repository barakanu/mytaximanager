import { beforeEach, describe, expect, it } from "vitest";
import { BootstrapManagerRefused, bootstrapFirstManager } from "@mtm/database/owner";
import { DEFAULT_LOCALE } from "@mtm/platform/i18n";
import { eraseAccountPersonalData } from "../../src/identity/accounts/lifecycle";
import { signInWithPassword } from "../../src/identity/sign-in";
import {
  createUser,
  db,
  ownerConnectionString,
  resetDatabase,
  TEMPORARY_PASSWORD_SHAPE,
} from "../support/helpers";

/**
 * The way in to a deployment nobody can sign in to yet.
 *
 * What has to hold: on a database with no account it opens exactly one
 * manager, who signs in with the temporary password and must replace it; it
 * leaves an actorless audit event that holds nothing secret; and once anybody
 * has an account it opens nothing — a second manager appearing beside the
 * first is what an attacker holding the owner's tools would want from it.
 */

beforeEach(async () => {
  await resetDatabase();
});

describe("bootstrapFirstManager", () => {
  it("opens the first manager, who signs in and must choose a password", async () => {
    const opened = await bootstrapFirstManager(ownerConnectionString(), {
      name: "  Ada Lovelace ",
      username: " ADA ",
      locale: DEFAULT_LOCALE,
    });

    expect(opened.temporaryPassword).toMatch(TEMPORARY_PASSWORD_SHAPE);
    const manager = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(manager).toMatchObject({
      name: "Ada Lovelace",
      username: "ada",
      email: null,
      locale: DEFAULT_LOCALE,
      isActive: true,
      mustChangePassword: true,
    });
    const membership = await db.membership.findFirstOrThrow({ where: { userId: opened.userId } });
    expect(membership.role).toBe("MANAGER");
    expect(manager.temporaryPasswordExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(manager.passwordHash).not.toContain(opened.temporaryPassword);

    expect(await signInWithPassword("ada", opened.temporaryPassword)).toMatchObject({
      ok: true,
      mustChangePassword: true,
    });
  });

  it("writes an actorless audit event that holds nothing secret", async () => {
    const opened = await bootstrapFirstManager(ownerConnectionString(), {
      name: "Ada Lovelace",
      email: "Ada@Example.com",
      locale: "en",
    });

    const events = await db.auditEvent.findMany({ where: { entityId: opened.userId } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: null, action: "CREATE", entityType: "User" });
    expect(events[0]!.after).toMatchObject({ role: "MANAGER", method: "bootstrap" });
    expect(JSON.stringify(events[0])).not.toContain(opened.temporaryPassword);

    const manager = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(manager).toMatchObject({ email: "ada@example.com", username: null, locale: "en" });
  });

  it("refuses once anybody has an account, and opens nothing", async () => {
    await createUser({ role: "MANAGER" });

    await expect(
      bootstrapFirstManager(ownerConnectionString(), {
        name: "Ada Lovelace",
        username: "ada",
        locale: DEFAULT_LOCALE,
      }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
    expect(await db.user.count()).toBe(1);
    expect(await db.auditEvent.count({ where: { entityType: "User", action: "CREATE" } })).toBe(0);
  });

  it("refuses its own second run", async () => {
    await bootstrapFirstManager(ownerConnectionString(), {
      name: "Ada Lovelace",
      username: "ada",
      locale: DEFAULT_LOCALE,
    });

    await expect(
      bootstrapFirstManager(ownerConnectionString(), {
        name: "Grace Hopper",
        username: "grace",
        locale: DEFAULT_LOCALE,
      }),
    ).rejects.toBeInstanceOf(BootstrapManagerRefused);
    expect(await db.user.count()).toBe(1);
  });

  it("opens exactly one manager when two runs race", async () => {
    const runs = await Promise.allSettled([
      bootstrapFirstManager(ownerConnectionString(), {
        name: "Ada Lovelace",
        username: "ada",
        locale: DEFAULT_LOCALE,
      }),
      bootstrapFirstManager(ownerConnectionString(), {
        name: "Grace Hopper",
        username: "grace",
        locale: DEFAULT_LOCALE,
      }),
    ]);

    expect(runs.filter((run) => run.status === "fulfilled")).toHaveLength(1);
    expect(await db.user.count()).toBe(1);
  });

  it("does not count an erased account: a fleet whose only manager left can start again", async () => {
    const departed = await createUser({ role: "MANAGER" });
    const successor = await createUser({ role: "MANAGER", email: "successor@test.local" });
    await db.user.update({ where: { id: departed.id }, data: { isActive: false } });
    await eraseAccountPersonalData(departed.id, successor);
    // The last one left erased too, by hand: nobody was left to ask.
    await db.user.update({
      where: { id: successor.id },
      data: {
        isActive: false,
        erasedAt: new Date(),
        name: "",
        email: null,
        username: "erased.last",
      },
    });

    const opened = await bootstrapFirstManager(ownerConnectionString(), {
      name: "Ada Lovelace",
      username: "ada",
      locale: DEFAULT_LOCALE,
    });

    expect(await db.user.count({ where: { erasedAt: null } })).toBe(1);
    expect(await signInWithPassword("ada", opened.temporaryPassword)).toMatchObject({ ok: true });
  });

  it("refuses to guess a language when the database ships several", async () => {
    // The schema no longer picks one; neither does the tool.
    await expect(
      bootstrapFirstManager(ownerConnectionString(), { name: "Ada Lovelace", username: "ada" }),
    ).rejects.toThrow(/Name the manager's language/);
    expect(await db.user.count()).toBe(0);
  });

  it("refuses a locale the migrations did not install", async () => {
    await expect(
      bootstrapFirstManager(ownerConnectionString(), {
        name: "Ada Lovelace",
        username: "ada",
        locale: "de",
      }),
    ).rejects.toThrow(/not installed/);
    expect(await db.user.count()).toBe(0);
  });
});

import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createAccount,
  deactivateAccount,
  eraseAccountPersonalData,
  reactivateAccount,
  updateAccountProfile,
} from "../../src/identity/accounts/lifecycle";
import { listManagedAccounts, managedAccount } from "../../src/identity/accounts/lookup";
import { resetAccountPassword } from "../../src/identity/accounts/credentials";
import { listConnectionHistory } from "../../src/identity/connections";
import { exportPersonalData } from "../../src/identity/personal-data-export";
import type { Actor } from "../../src/shared/actor";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * Who may act on another person's account, decided by the service itself.
 *
 * The web's guard decides what a person is shown; this is what happens when a
 * call reaches the service anyway — from a route that forgot, a script, the
 * next entry point. Every act on someone else's account is tried by each
 * actor who must be refused, and each must leave nothing behind except the
 * `AUTHORIZATION_DENIED` the role gate writes: no other row changed.
 */

let manager: Actor;
let target: { id: string };
let withdrawn: { id: string };

beforeEach(async () => {
  await resetDatabase();
  manager = await createUser({ role: "MANAGER", username: "keeper" });
  target = await createUser({ role: "PARTNER", username: "target" });
  withdrawn = await createUser({ role: "PARTNER", username: "withdrawn", isActive: false });
});

/** Each actor that is not an active fleet manager, however their session reads. */
const refusedActors: Record<string, () => Promise<Actor>> = {
  "a partner": () => createUser({ role: "PARTNER" }),
  "a manager whose access was withdrawn": () => createUser({ role: "MANAGER", isActive: false }),
  "a manager whose account was erased": async () => {
    const departed = await createUser({ role: "MANAGER", isActive: false });
    await eraseAccountPersonalData(departed.id, manager);
    return departed;
  },
  // The session was read before the demotion landed: the database decides.
  "a manager demoted since the session was read": async () => {
    const demoted = await createUser({ role: "PARTNER" });
    return { id: demoted.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID };
  },
};

/** Each act on another account, as the actor under test would attempt it. */
const acts: Record<string, (actor: Actor) => Promise<unknown>> = {
  createAccount: (actor) =>
    createAccount(
      {
        name: "Emmy Noether",
        role: "MANAGER",
        username: "noether",
        email: null,
        password: "a-long-enough-password",
        locale: "en",
      },
      actor,
    ),
  updateAccountProfile: (actor) =>
    updateAccountProfile(
      target.id,
      { name: "Renamed", username: "renamed", email: null, reason: "taken over" },
      actor,
    ),
  deactivateAccount: (actor) => deactivateAccount(target.id, actor),
  reactivateAccount: (actor) => reactivateAccount(withdrawn.id, actor),
  eraseAccountPersonalData: (actor) => eraseAccountPersonalData(withdrawn.id, actor),
  resetAccountPassword: (actor) => resetAccountPassword(target.id, actor),
  listManagedAccounts: (actor) => listManagedAccounts(actor),
  managedAccount: (actor) => managedAccount(actor, target.id),
  listConnectionHistory: (actor) => listConnectionHistory(target.id, actor),
  exportPersonalData: (actor) => exportPersonalData("user", target.id, actor),
};

describe.each(Object.entries(refusedActors))("%s", (_who, makeActor) => {
  it.each(Object.keys(acts))("is refused %s, and leaves nothing behind", async (act) => {
    const actor = await makeActor();
    const otherEventsBefore = await db.auditEvent.count({
      where: { action: { not: "AUTHORIZATION_DENIED" } },
    });
    const accountsBefore = await db.user.findMany({ orderBy: { id: "asc" } });

    await expect(acts[act]!(actor)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    expect(
      await db.auditEvent.count({
        where: { action: "AUTHORIZATION_DENIED", actorId: actor.id },
      }),
    ).toBeGreaterThan(0);
    expect(await db.auditEvent.count({ where: { action: { not: "AUTHORIZATION_DENIED" } } })).toBe(
      otherEventsBefore,
    );
    expect(await db.user.findMany({ orderBy: { id: "asc" } })).toEqual(accountsBefore);
  });
});

describe("an active fleet manager", () => {
  it.each(Object.keys(acts))("may %s", async (act) => {
    await acts[act]!(manager);
  });

  it("reads one account as the list does, and is told when there is none", async () => {
    const list = await listManagedAccounts(manager);
    expect(await managedAccount(manager, target.id)).toEqual(
      list.find((account) => account.id === target.id),
    );
    await expect(
      managedAccount(manager, "00000000-0000-7000-8000-000000000000"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is refused withdrawing their own access", async () => {
    await expect(deactivateAccount(manager.id, manager)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: manager.id } })).isActive).toBe(true);
  });
});

describe("anyone", () => {
  it("reads and exports their own account without being a manager", async () => {
    const partner = await createUser({ role: "PARTNER" });
    await expect(listConnectionHistory(partner.id, partner)).resolves.toEqual([]);
    await expect(exportPersonalData("user", partner.id, partner)).resolves.toMatchObject({
      fileName: expect.stringContaining(partner.id),
    });
  });

  it("corrects their own name without being a manager", async () => {
    const partner = await createUser({ role: "PARTNER", username: "meitner" });
    await updateAccountProfile(
      partner.id,
      { name: "Lise Meitner", username: "meitner", email: null, reason: "spelling" },
      partner,
    );
    expect((await db.user.findUniqueOrThrow({ where: { id: partner.id } })).name).toBe(
      "Lise Meitner",
    );
  });
});

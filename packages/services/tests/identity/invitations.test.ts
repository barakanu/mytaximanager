import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet, LEGACY_FLEET_ID } from "@mtm/database";
import {
  acceptInvitation,
  acceptInvitationWithNewAccount,
  createInvitation,
  invitationForToken,
  listPendingInvitations,
  revokeInvitation,
} from "../../src/identity/invitations";
import { listAccountFleets } from "../../src/identity/sessions";
import { signupFleet } from "../../src/identity/signup";
import { createManager, createPartner, db, resetDatabase } from "../support/helpers";

/**
 * Joining a fleet by a link: made by a manager, revocable, good once and for
 * a week, opened with the account one has or with one of one's own.
 */

beforeEach(resetDatabase);

const PASSWORD = "correct-horse-battery-staple";

describe("making a link", () => {
  it("offers a role, lists it while open, and closes it when revoked", async () => {
    const manager = await createManager();
    const issued = await createInvitation(manager, "PARTNER");
    expect(issued.token.length).toBeGreaterThan(20);
    expect(await listPendingInvitations(manager)).toEqual([
      expect.objectContaining({ id: issued.id, role: "PARTNER", createdBy: "Test manager" }),
    ]);
    expect(await invitationForToken(issued.token)).toMatchObject({
      role: "PARTNER",
      inviterName: "Test manager",
      state: "open",
    });
    await revokeInvitation(manager, issued.id);
    expect(await listPendingInvitations(manager)).toEqual([]);
    expect(await invitationForToken(issued.token)).toMatchObject({ state: "revoked" });
    // The token itself is never stored.
    const row = await db.invitation.findUniqueOrThrow({ where: { id: issued.id } });
    expect(row.tokenHash).not.toBe(issued.token);
  });

  it("is a manager's, for a role that exists", async () => {
    const partner = await createPartner();
    await expect(createInvitation(partner, "PARTNER")).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    const manager = await createManager();
    await expect(createInvitation(manager, "OWNER")).rejects.toMatchObject({
      messageKey: "errors.INVALID_INPUT",
    });
  });

  it("knows no link nobody issued, and one that has expired", async () => {
    const manager = await createManager();
    expect(await invitationForToken("never-issued-token-value")).toBeNull();
    const issued = await createInvitation(manager, "MANAGER");
    const nextMonth = new Date(Date.now() + 30 * 86_400_000);
    expect(await invitationForToken(issued.token, nextMonth)).toMatchObject({ state: "expired" });
    await expect(acceptInvitation(issued.token, manager.id, nextMonth)).rejects.toMatchObject({
      messageKey: "invitations.linkInvalid",
    });
  });
});

describe("opening a link", () => {
  it("opens an account of the invitee's own and seats it with the role offered", async () => {
    const manager = await createManager();
    const issued = await createInvitation(manager, "PARTNER");
    const joined = await acceptInvitationWithNewAccount(issued.token, {
      name: "New Partner",
      username: "New-Partner",
      email: null,
      password: PASSWORD,
      locale: "en",
    });
    expect(joined.fleetId).toBe(LEGACY_FLEET_ID);
    enterFleet(LEGACY_FLEET_ID);
    const membership = await db.membership.findUniqueOrThrow({
      where: { fleetId_userId: { fleetId: LEGACY_FLEET_ID, userId: joined.userId } },
    });
    expect(membership).toMatchObject({ role: "PARTNER", isActive: true });
    const user = await db.user.findUniqueOrThrow({ where: { id: joined.userId } });
    expect(user).toMatchObject({
      username: "new-partner",
      mustChangePassword: false,
      locale: "en",
    });
    expect(await invitationForToken(issued.token)).toMatchObject({ state: "used" });
    await expect(
      acceptInvitationWithNewAccount(issued.token, {
        name: "Late",
        username: "late",
        password: PASSWORD,
      }),
    ).rejects.toMatchObject({ messageKey: "invitations.linkInvalid" });
  });

  it("leaves no account behind when the handle is taken", async () => {
    const manager = await createManager();
    await createPartner("taken@example.test");
    const issued = await createInvitation(manager, "PARTNER");
    await expect(
      acceptInvitationWithNewAccount(issued.token, {
        name: "Clash",
        username: "clash",
        email: "taken@example.test",
        password: PASSWORD,
      }),
    ).rejects.toMatchObject({ messageKey: "settings.emailTaken" });
    expect(await invitationForToken(issued.token)).toMatchObject({ state: "open" });
  });

  it("seats someone who already runs another fleet, and they can switch to it", async () => {
    const other = await signupFleet({
      name: "Owner",
      fleetName: "Other cabs",
      username: "other-owner",
      email: "other-owner@example.test",
      password: PASSWORD,
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    const manager = await createManager();
    const issued = await createInvitation(manager, "MANAGER_PARTNER");
    await expect(acceptInvitation(issued.token, other.userId)).resolves.toEqual({
      fleetId: LEGACY_FLEET_ID,
    });
    const fleets = await listAccountFleets(other.userId);
    expect(fleets.map((row) => row.name).sort()).toEqual(["Fleet", "Other cabs"]);
  });

  it("gives back a seat someone had left, with the role offered", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    enterFleet(LEGACY_FLEET_ID);
    await db.membership.updateMany({
      where: { fleetId: LEGACY_FLEET_ID, userId: partner.id },
      data: { isActive: false },
    });
    const issued = await createInvitation(manager, "MANAGER");
    await acceptInvitation(issued.token, partner.id);
    const membership = await db.membership.findUniqueOrThrow({
      where: { fleetId_userId: { fleetId: LEGACY_FLEET_ID, userId: partner.id } },
    });
    expect(membership).toMatchObject({ isActive: true, role: "MANAGER" });
  });
});

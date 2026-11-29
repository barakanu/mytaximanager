import { beforeEach, describe, expect, it } from "vitest";
import { enterActor, enterFleet, LEGACY_FLEET_ID } from "@mtm/database";
import { TEMPORARY_PASSWORD_LIFETIME_MS, verifySecret } from "@mtm/platform/security";
import { AppError } from "@mtm/domain/errors";
import { DEFAULT_LOCALE } from "@mtm/platform/i18n";
import {
  createAccount,
  deactivateAccount,
  grantMembership,
  eraseAccountPersonalData,
  reactivateAccount,
  updateAccountProfile,
} from "../../src/identity/accounts/lifecycle";
import { resetAccountPassword } from "../../src/identity/accounts/credentials";
import {
  findAccountForSignIn,
  listManagedAccounts,
  listPartners,
} from "../../src/identity/accounts/lookup";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import { signupFleet } from "../../src/identity/signup";
import { openSession } from "../../src/identity/sessions";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * An account's life: opened, corrected, withdrawn, given back, erased.
 *
 * Who may do each is `authorization.test.ts`; what is proved here is what each
 * does to the account and what it leaves in the trail — never an identifier
 * erasure would have to reach.
 */

const NEW_ACCOUNT = {
  name: "Emmy Noether",
  role: "PARTNER",
  username: "noether",
  email: null,
  password: "a-long-enough-password",
  locale: "en",
} as const;

/** The manager every account here is opened by. */
let keeper: Awaited<ReturnType<typeof createUser>>;

async function roleOf(userId: string) {
  const membership = await db.membership.findUniqueOrThrow({
    where: { fleetId_userId: { fleetId: LEGACY_FLEET_ID, userId } },
  });
  return membership.role;
}

beforeEach(async () => {
  await resetDatabase();
  keeper = await createUser({ role: "MANAGER", username: "keeper" });
});

describe("createAccount", () => {
  it("stores a hash, never the password", async () => {
    const { id } = await createAccount(NEW_ACCOUNT, keeper);

    const user = await db.user.findUniqueOrThrow({ where: { id } });
    expect(user.passwordHash).not.toContain(NEW_ACCOUNT.password);
    expect(await verifySecret(NEW_ACCOUNT.password, user.passwordHash)).toBe(true);
    expect(user.isActive).toBe(true);
  });

  it("refuses a password that can be guessed, before it is hashed", async () => {
    await expect(
      createAccount({ ...NEW_ACCOUNT, password: "azertyuiop" }, keeper),
    ).rejects.toMatchObject({ messageKey: "validation.passwordGuessable" });
    expect(await db.user.count({ where: { username: "noether" } })).toBe(0);
  });

  it("reads the language it is given, or the fleet's default one", async () => {
    // The schema names no language any more: an insert that says none fails.
    const named = await createAccount(NEW_ACCOUNT, keeper);
    const unnamed = await createAccount(
      {
        name: "Sophie Germain",
        role: "PARTNER",
        username: "germain",
        email: null,
        password: NEW_ACCOUNT.password,
      },
      keeper,
    );

    expect((await db.user.findUniqueOrThrow({ where: { id: named.id } })).locale).toBe("en");
    expect((await db.user.findUniqueOrThrow({ where: { id: unnamed.id } })).locale).toBe(
      DEFAULT_LOCALE,
    );

    // The default is a setting: a manager changes it, and the next account
    // opened without a language speaks it.
    await updateFleetSettings({ defaultLocale: "en", reason: "the partners read English" }, keeper);
    const later = await createAccount(
      {
        name: "Ada Lovelace",
        role: "PARTNER",
        username: "lovelace",
        email: null,
        password: NEW_ACCOUNT.password,
      },
      keeper,
    );
    expect((await db.user.findUniqueOrThrow({ where: { id: later.id } })).locale).toBe("en");
    await expect(
      db.$executeRaw`
        INSERT INTO users (id, name, username, "passwordHash")
        VALUES (gen_random_uuid(), 'No language', 'nolanguage', 'x')
      `,
    ).rejects.toThrow(/locale/);
  });

  it("accepts an address with no handle, and the reverse", async () => {
    // Not everyone running a fleet has an email address, and requiring one
    // would keep them out of their own books.
    await createAccount({ ...NEW_ACCOUNT, username: null, email: "partner@example.com" }, keeper);
    await createAccount(
      { ...NEW_ACCOUNT, name: "Sofia Kovalevskaya", username: "kovalevskaya" },
      keeper,
    );
    expect(
      await db.membership.count({ where: { fleetId: LEGACY_FLEET_ID, role: "PARTNER" } }),
    ).toBe(2);
  });

  it("treats the password the manager chose as temporary, for 72 hours", async () => {
    const before = Date.now();
    const { id } = await createAccount(NEW_ACCOUNT, keeper);

    const user = await db.user.findUniqueOrThrow({ where: { id } });
    expect(user.mustChangePassword).toBe(true);
    const expiresIn = user.temporaryPasswordExpiresAt!.getTime() - before;
    expect(expiresIn).toBeGreaterThanOrEqual(TEMPORARY_PASSWORD_LIFETIME_MS - 1_000);
    expect(expiresIn).toBeLessThanOrEqual(TEMPORARY_PASSWORD_LIFETIME_MS + 5_000);
  });

  it("stores identifiers lowercase, so they sign in however they are typed", async () => {
    const { id } = await createAccount(
      { ...NEW_ACCOUNT, username: null, email: "  Emmy.Noether@Example.com " },
      keeper,
    );

    const user = await db.user.findUniqueOrThrow({ where: { id } });
    expect(user.email).toBe("emmy.noether@example.com");
    expect(await findAccountForSignIn("EMMY.NOETHER@example.com")).toMatchObject({ id });
  });

  it("refuses a second account whose address differs only in case", async () => {
    await createAccount({ ...NEW_ACCOUNT, username: null, email: "noether@example.com" }, keeper);
    await expect(
      createAccount({ ...NEW_ACCOUNT, username: null, email: "Noether@Example.com" }, keeper),
    ).rejects.toMatchObject({ messageKey: "settings.emailTaken" });
  });

  it("is backed by the database, which refuses an identifier stored in capitals", async () => {
    // Written around the service, which would have lowercased them.
    await expect(createUser({ role: "PARTNER", email: "Curie@example.com" })).rejects.toThrow(
      /users_email_lowercase/,
    );
    await expect(createUser({ role: "PARTNER", username: "Curie" })).rejects.toThrow(
      /users_username_lowercase/,
    );
  });

  it("says which identifier collided", async () => {
    await createAccount(NEW_ACCOUNT, keeper);

    await expect(createAccount(NEW_ACCOUNT, keeper)).rejects.toMatchObject({
      messageKey: "settings.usernameTaken",
    });
    await expect(
      createAccount({ ...NEW_ACCOUNT, username: "another", email: null }, keeper),
    ).resolves.toBeTruthy();
  });
});

describe("updateAccountProfile", () => {
  it("lets someone correct their own name and identifier, without writing them into the audit", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });

    await updateAccountProfile(
      partner.id,
      { name: "Emmy Noether", username: "noether", email: null, reason: "corrected profile" },
      partner,
    );

    const stored = await db.user.findUniqueOrThrow({ where: { id: partner.id } });
    expect(stored).toMatchObject({
      name: "Emmy Noether",
      username: "noether",
      email: null,
    });
    expect(await roleOf(partner.id)).toBe("PARTNER");

    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityId: partner.id, action: "UPDATE" },
    });
    expect(JSON.stringify(event)).not.toContain("Emmy");
    expect(JSON.stringify(event)).not.toContain("noether");
    expect(event.after).toMatchObject({ hadUsername: true, hadEmail: false });
  });

  it("refuses a partner who tries to grant themselves a role", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });

    await expect(
      updateAccountProfile(
        partner.id,
        {
          name: partner.name,
          username: null,
          email: partner.email,
          role: "MANAGER",
          reason: "corrected profile",
        },
        partner,
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await roleOf(partner.id)).toBe("PARTNER");
  });

  it("lets a manager change another account's role", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });

    await updateAccountProfile(
      partner.id,
      {
        name: "Sofia Kovalevskaya",
        username: null,
        email: partner.email,
        role: "MANAGER_PARTNER",
        reason: "corrected profile",
      },
      keeper,
    );

    expect(await roleOf(partner.id)).toBe("MANAGER_PARTNER");
  });

  it("refuses to take the role off the last active manager", async () => {
    await expect(
      updateAccountProfile(
        keeper.id,
        {
          name: keeper.name,
          username: keeper.username,
          email: null,
          role: "PARTNER",
          reason: "corrected profile",
        },
        keeper,
      ),
    ).rejects.toMatchObject({ messageKey: "settings.lastManagerRole" });
    expect(await roleOf(keeper.id)).toBe("MANAGER");
  });

  it("writes nothing when the profile comes back as it stands", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });
    const before = await db.auditEvent.count({ where: { entityId: partner.id } });

    await updateAccountProfile(
      partner.id,
      {
        name: partner.name,
        username: partner.username,
        email: partner.email,
        reason: "checked against the register",
      },
      keeper,
    );

    expect(await db.auditEvent.count({ where: { entityId: partner.id } })).toBe(before);
  });

  it("says when the username it is given is another account's", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });

    await expect(
      updateAccountProfile(
        partner.id,
        {
          name: partner.name,
          username: keeper.username,
          email: partner.email,
          reason: "corrected profile",
        },
        keeper,
      ),
    ).rejects.toMatchObject({ messageKey: "settings.usernameTaken" });
    expect((await db.user.findUniqueOrThrow({ where: { id: partner.id } })).username).toBe(
      partner.username,
    );
  });

  it("counts a managing partner as the manager who remains", async () => {
    await createUser({ role: "MANAGER_PARTNER" });

    await updateAccountProfile(
      keeper.id,
      {
        name: keeper.name,
        username: keeper.username,
        email: null,
        role: "PARTNER",
        reason: "corrected profile",
      },
      keeper,
    );
    expect(await roleOf(keeper.id)).toBe("PARTNER");
  });

  it("says which identifier collided", async () => {
    const manager = await createUser({ role: "MANAGER", email: "manager@test.local" });
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });

    await expect(
      updateAccountProfile(
        partner.id,
        {
          name: partner.name,
          username: null,
          email: manager.email,
          role: "PARTNER",
          reason: "corrected profile",
        },
        keeper,
      ),
    ).rejects.toMatchObject({ messageKey: "settings.emailTaken" });
  });

  it("refuses an account whose personal data was erased", async () => {
    const partner = await createUser({ role: "PARTNER", email: "partner@test.local" });
    await deactivateAccount(partner.id, keeper);
    await eraseAccountPersonalData(partner.id, keeper);

    await expect(
      updateAccountProfile(
        partner.id,
        { name: "Emmy Noether", username: "noether", email: null, reason: "corrected profile" },
        keeper,
      ),
    ).rejects.toMatchObject({ messageKey: "settings.accountErased" });
  });
});

describe("reactivateAccount", () => {
  it("gives an account back its access", async () => {
    const { id } = await createAccount(NEW_ACCOUNT, keeper);

    await deactivateAccount(id, keeper);
    expect((await db.user.findUniqueOrThrow({ where: { id } })).isActive).toBe(false);

    await reactivateAccount(id, keeper);
    expect((await db.user.findUniqueOrThrow({ where: { id } })).isActive).toBe(true);

    const listed = await listManagedAccounts(keeper);
    expect(listed.find((account) => account.id === id)?.isActive).toBe(true);
  });

  it("refuses an account that does not exist", async () => {
    await expect(
      reactivateAccount("00000000-0000-7000-8000-000000000000", keeper),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("listPartners", () => {
  it("returns active capital partners, not a plain manager", async () => {
    // `keeper`, a plain manager, is there too.
    await createUser({ role: "PARTNER", name: "Lise Meitner" });
    await createUser({ role: "MANAGER_PARTNER", name: "Marie Curie" });
    await createUser({ role: "PARTNER", name: "Former partner", isActive: false });

    expect((await listPartners(keeper)).map((partner) => partner.name)).toEqual([
      "Lise Meitner",
      "Marie Curie",
    ]);
  });

  it("returns a new fleet's own founder, and nobody from the first fleet", async () => {
    await createUser({ role: "PARTNER", name: "Lise Meitner" });
    const opened = await signupFleet({
      name: "Quincy Founder",
      fleetName: "Quay cabs",
      username: "quincy-founder",
      email: "quincy-founder@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterActor(opened.userId);
    enterFleet(opened.fleetId);
    const founder = {
      id: opened.userId,
      fleetId: opened.fleetId,
      role: "MANAGER_PARTNER" as const,
    };

    expect((await listPartners(founder)).map((partner) => partner.name)).toEqual([
      "Quincy Founder",
    ]);
  });
});

describe("grantMembership", () => {
  it("seats an existing account without replacing the password", async () => {
    const opened = await signupFleet({
      name: "Grace Hopper",
      fleetName: "Grace's cabs",
      username: "grace-grant",
      email: "grace-grant@example.com",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    const before = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    enterActor(keeper.id);
    enterFleet(LEGACY_FLEET_ID);

    const granted = await grantMembership({ identifier: "Grace-Grant", role: "PARTNER" }, keeper);

    expect(granted.id).toBe(opened.userId);
    const after = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.mustChangePassword).toBe(false);
    await expect(roleOf(opened.userId)).resolves.toBe("PARTNER");
    await expect(
      grantMembership({ identifier: "grace-grant@example.com", role: "MANAGER" }, keeper),
    ).rejects.toMatchObject({ messageKey: "settings.alreadyMember" });
    await expect(
      grantMembership({ identifier: "nobody-here", role: "PARTNER" }, keeper),
    ).rejects.toMatchObject({ messageKey: "settings.accountNotFound" });
    await expect(
      grantMembership({ identifier: "   ", role: "PARTNER" }, keeper),
    ).rejects.toMatchObject({ messageKey: "validation.identifierRequired" });
  });

  it("opens a withdrawn seat again and lets the person sign in", async () => {
    const partner = await createUser({ role: "PARTNER", username: "seasonal" });
    await deactivateAccount(partner.id, keeper);
    expect((await db.user.findUniqueOrThrow({ where: { id: partner.id } })).isActive).toBe(false);

    await grantMembership({ identifier: "seasonal", role: "MANAGER" }, keeper);

    const user = await db.user.findUniqueOrThrow({ where: { id: partner.id } });
    expect(user.isActive).toBe(true);
    await expect(roleOf(partner.id)).resolves.toBe("MANAGER");
  });
});

describe("deactivateAccount", () => {
  it("closes every session, device and push endpoint of the account it withdraws", async () => {
    const partner = await createUser({ role: "PARTNER" });
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${partner.id}, true)`;
      await tx.session.create({
        data: {
          tokenHash: "hash-partner",
          userId: partner.id,
          fleetId: LEGACY_FLEET_ID,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    });
    await db.trustedDevice.create({ data: { tokenHash: "device-partner", userId: partner.id } });
    await db.pushSubscription.create({
      data: {
        userId: partner.id,
        endpoint: "https://push.example.com/partner",
        p256dh: "p",
        auth: "a",
      },
    });

    await deactivateAccount(partner.id, keeper);

    expect(await db.session.count({ where: { userId: partner.id } })).toBe(0);
    expect(await db.trustedDevice.count({ where: { userId: partner.id } })).toBe(0);
    expect(await db.pushSubscription.count({ where: { userId: partner.id } })).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: partner.id } })).isActive).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: keeper.id } })).isActive).toBe(true);
  });

  it("withdraws this fleet and leaves another fleet's seat and session", async () => {
    const opened = await signupFleet({
      name: "Ada Lovelace",
      fleetName: "Ada's cabs",
      username: "ada-other",
      email: "ada-other@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterActor(keeper.id);
    enterFleet(LEGACY_FLEET_ID);
    await grantMembership({ identifier: "ada-other", role: "PARTNER" }, keeper);
    const there = await openSession(opened.userId, { fleetId: opened.fleetId });
    await openSession(opened.userId, { fleetId: LEGACY_FLEET_ID });
    enterActor(keeper.id);
    enterFleet(LEGACY_FLEET_ID);

    await deactivateAccount(opened.userId, keeper);

    const user = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(user.isActive).toBe(true);
    enterActor(opened.userId);
    const seats = await db.membership.findMany({
      where: { userId: opened.userId },
      select: { fleetId: true, isActive: true },
    });
    expect(seats).toEqual(
      expect.arrayContaining([
        { fleetId: opened.fleetId, isActive: true },
        { fleetId: LEGACY_FLEET_ID, isActive: false },
      ]),
    );
    const remaining = await db.session.findMany({ where: { userId: opened.userId } });
    expect(remaining.map((row) => row.fleetId)).toEqual([opened.fleetId]);
    expect(there.token.length).toBeGreaterThan(0);
  });

  it("allows it while another manager remains, a managing partner counting as one", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await deactivateAccount(manager.id, keeper);
    expect((await db.user.findUniqueOrThrow({ where: { id: manager.id } })).isActive).toBe(false);

    const managing = await createUser({ role: "MANAGER_PARTNER" });
    await deactivateAccount(keeper.id, managing);
    expect((await db.user.findUniqueOrThrow({ where: { id: keeper.id } })).isActive).toBe(false);
  });

  // An actor must be an active manager, and may not withdraw themselves: one
  // at a time, the last manager can never be reached. Two at once can — each
  // withdrawing the other while both still count two — and that is the race
  // the guard exists for.
  it.each([
    ["two managers", "MANAGER"],
    ["a manager and a managing partner", "MANAGER_PARTNER"],
  ] as const)("keeps one manager when %s withdraw each other at once", async (_who, role) => {
    // `keeper` and this one are the fleet's only two managers.
    const other = await createUser({ role });
    const race = await Promise.allSettled([
      deactivateAccount(other.id, keeper),
      deactivateAccount(keeper.id, other),
    ]);
    expect(race.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const [refused] = race.filter((outcome) => outcome.status === "rejected");
    // Refused as a rule, not as a deadlock: the managers are locked in one order.
    expect(refused?.reason).toBeInstanceOf(AppError);
    expect(
      await db.user.count({
        where: { id: { in: [keeper.id, other.id] }, isActive: true },
      }),
    ).toBe(1);
  });
});

describe("eraseAccountPersonalData", () => {
  it("scrubs identifiers from an inactive account without PII in the audit", async () => {
    const partner = await createUser({ role: "PARTNER", email: "erase-me@test.local" });
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${partner.id}, true)`;
      await tx.session.create({
        data: {
          tokenHash: "left-behind",
          userId: partner.id,
          fleetId: LEGACY_FLEET_ID,
          expiresAt: new Date(Date.now() + 1e6),
        },
      });
    });
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });
    await eraseAccountPersonalData(partner.id, keeper);

    const stored = await db.user.findUniqueOrThrow({ where: { id: partner.id } });
    expect(stored.name).toBe("");
    expect(stored.email).toBeNull();
    expect(stored.username?.startsWith("erased.")).toBe(true);
    expect(stored.erasedAt).not.toBeNull();

    const audit = await db.auditEvent.findFirst({
      where: { entityType: "User", entityId: partner.id, action: "ANONYMIZE" },
    });
    const before = audit?.before as Record<string, unknown>;
    expect(before.email).toBeUndefined();
    expect(before.username).toBeUndefined();
    expect(before.hadEmail).toBe(true);
    // A session written after the deactivation still named the browser.
    expect(await db.session.count({ where: { userId: partner.id } })).toBe(0);

    await expect(reactivateAccount(partner.id, keeper)).rejects.toMatchObject({
      messageKey: "settings.accountErased",
    });
  });

  it("refuses to erase an account that is still active", async () => {
    const partner = await createUser({ role: "PARTNER", email: "still-active@test.local" });
    await expect(eraseAccountPersonalData(partner.id, keeper)).rejects.toMatchObject({
      messageKey: "settings.eraseRequiresInactive",
    });
  });

  it("refuses to erase a person who has no seat in this fleet", async () => {
    const opened = await signupFleet({
      name: "Elsewhere",
      fleetName: "Other cabs",
      username: "elsewhere",
      email: "elsewhere@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    const before = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    await db.user.update({ where: { id: opened.userId }, data: { isActive: false } });
    enterActor(keeper.id);
    enterFleet(LEGACY_FLEET_ID);

    await expect(eraseAccountPersonalData(opened.userId, keeper)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const after = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(after.username).toBe(before.username);
    expect(after.erasedAt).toBeNull();
  });
});

describe("a person who also sits in another fleet", () => {
  it("keeps their sign-in, and still allows the role in this fleet to change", async () => {
    const opened = await signupFleet({
      name: "Ada Lovelace",
      fleetName: "Ada's cabs",
      username: "ada-shared",
      email: "ada-shared@example.com",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterActor(keeper.id);
    enterFleet(LEGACY_FLEET_ID);
    await grantMembership({ identifier: "ada-shared", role: "PARTNER" }, keeper);
    const before = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });

    await expect(
      updateAccountProfile(
        opened.userId,
        {
          name: "Someone else",
          username: "renamed",
          email: before.email,
          reason: "corrected profile",
        },
        keeper,
      ),
    ).rejects.toMatchObject({ messageKey: "settings.identityShared" });
    await expect(resetAccountPassword(opened.userId, keeper)).rejects.toMatchObject({
      messageKey: "settings.identityShared",
    });
    await expect(eraseAccountPersonalData(opened.userId, keeper)).rejects.toMatchObject({
      messageKey: "settings.eraseShared",
    });

    await updateAccountProfile(
      opened.userId,
      {
        name: before.name,
        username: before.username,
        email: before.email,
        role: "MANAGER",
        reason: "corrected profile",
      },
      keeper,
    );
    expect(await roleOf(opened.userId)).toBe("MANAGER");
    const after = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.username).toBe(before.username);

    enterActor(opened.userId);
    enterFleet(opened.fleetId);
    await updateAccountProfile(
      opened.userId,
      {
        name: "Ada Lovelace renamed",
        username: before.username,
        email: before.email,
        reason: "corrected profile",
      },
      { id: opened.userId, fleetId: opened.fleetId, role: "MANAGER" },
    );
    expect((await db.user.findUniqueOrThrow({ where: { id: opened.userId } })).name).toBe(
      "Ada Lovelace renamed",
    );
  });
});

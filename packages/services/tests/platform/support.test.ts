import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { enterActor } from "@mtm/database";
import { accountThrottleIdentity, verifySecret } from "@mtm/platform/security";
import {
  closeAccountAccess,
  grantOperator,
  mfaCoverage,
  platformAccount,
  platformAccounts,
  platformBlockedAccounts,
  operatorRoster,
  platformSecurityEvents,
  platformSecurityPressure,
  platformStatus,
  resetAccountPasswordAsOperator,
  revokeOperator,
  sendAccountResetLink,
  sendOperatorTestMail,
  unblockAccountSignIn,
} from "../../src";
import { signupFleet } from "../../src/identity/signup";
import { reserveSignInAttempt } from "../../src/identity/sign-in-limit";
import { lastBackup } from "../../src/platform/status";
import {
  asOwner,
  createManager,
  createPartner,
  createPlatformOperator,
  createUser,
  db,
  literal,
  resetDatabase,
  TEMPORARY_PASSWORD_SHAPE,
} from "../support/helpers";

/**
 * The console's support desk, security trail, platform state and roster: an
 * operator reaches any account whichever fleet holds it, every act says why
 * and lands on the trail with no fleet, and nobody else gets in.
 */

beforeEach(resetDatabase);

const REASON = "Telephone call from the holder";

async function otherFleet(username: string) {
  return signupFleet({
    name: `Owner ${username}`,
    fleetName: `Fleet ${username}`,
    username,
    email: `${username}@example.test`,
    password: "correct-horse-battery-staple",
    timeZone: "UTC",
    currencyCode: "XOF",
  });
}

/** A live session written as the schema owner, as a sign-in would have. */
async function openSession(userId: string, fleetId: string, token: string): Promise<void> {
  await asOwner(
    `INSERT INTO sessions (id, "tokenHash", "userId", "fleetId", "expiresAt")
     VALUES (uuidv7(), ${literal(token)}, ${literal(userId)}, ${literal(fleetId)},
             now() + interval '1 hour')`,
  );
}

async function fillSignInWindow(userId: string): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await reserveSignInAttempt(accountThrottleIdentity(userId), "203.0.113.5");
  }
}

describe("the support desk", () => {
  it("finds an account whichever fleet holds it, and opens to operators alone", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("elsewhere");
    const found = await platformAccounts(operator.id, "ELSEWHERE@example");
    expect(found.map((account) => account.id)).toEqual([elsewhere.userId]);
    expect(found[0]?.memberships).toEqual([
      expect.objectContaining({
        fleetId: elsewhere.fleetId,
        role: "MANAGER_PARTNER",
        isActive: true,
      }),
    ]);
    expect(found[0]?.owesSecondFactor).toBe(true);
    expect((await platformAccounts(operator.id, "")).length).toBeGreaterThanOrEqual(2);

    const manager = await createManager();
    await expect(platformAccounts(manager.id, "")).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await expect(platformAccount(manager.id, elsewhere.userId)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("says when a sign-in window is full, and lifts it with a reason on the trail", async () => {
    const operator = await createPlatformOperator();
    const partner = await createPartner();
    await fillSignInWindow(partner.id);

    const blocked = await platformAccount(operator.id, partner.id);
    expect(blocked.signIn.attempts).toBe(8);
    expect(blocked.signIn.blockedUntil).toBeInstanceOf(Date);
    expect((await platformBlockedAccounts(operator.id)).map((account) => account.id)).toEqual([
      partner.id,
    ]);

    await expect(unblockAccountSignIn(operator.id, partner.id, "  ")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await unblockAccountSignIn(operator.id, partner.id, REASON);
    expect((await platformAccount(operator.id, partner.id)).signIn).toEqual({
      attempts: 0,
      blockedUntil: null,
    });
    expect(await platformBlockedAccounts(operator.id)).toEqual([]);
    const event = await db.auditEvent.findFirstOrThrow({ where: { action: "SIGN_IN_UNBLOCKED" } });
    expect(event).toMatchObject({
      actorId: operator.id,
      entityId: partner.id,
      fleetId: null,
      reason: REASON,
    });
    expect(event.before).toMatchObject({ attempts: 8, blocked: true });
  });

  it("gives a temporary password to a person in two fleets, closing what the old one opened", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("twofleets");
    const local = await createManager();
    await db.membership.create({
      data: { fleetId: local.fleetId, userId: elsewhere.userId, role: "PARTNER" },
    });
    await openSession(elsewhere.userId, elsewhere.fleetId, "token-a");
    await openSession(elsewhere.userId, local.fleetId, "token-b");
    enterActor(elsewhere.userId);
    await db.webAuthnCredential.create({
      data: { userId: elsewhere.userId, credentialId: "lost", publicKey: "cHVibGlj" },
    });
    await fillSignInWindow(elsewhere.userId);
    expect((await platformAccount(operator.id, elsewhere.userId)).openSessions).toBe(2);

    const { temporaryPassword } = await resetAccountPasswordAsOperator(
      operator.id,
      elsewhere.userId,
      REASON,
    );
    expect(temporaryPassword).toMatch(TEMPORARY_PASSWORD_SHAPE);
    const account = await platformAccount(operator.id, elsewhere.userId);
    expect(account).toMatchObject({
      mustChangePassword: true,
      passkeys: 0,
      openSessions: 0,
      signIn: { attempts: 0, blockedUntil: null },
    });
    const stored = await db.user.findUniqueOrThrow({ where: { id: elsewhere.userId } });
    expect(await verifySecret(temporaryPassword, stored.passwordHash)).toBe(true);
    const reset = await db.auditEvent.findFirstOrThrow({ where: { action: "PASSWORD_RESET" } });
    expect(reset).toMatchObject({ actorId: operator.id, fleetId: null, reason: REASON });
    expect(reset.after).toMatchObject({
      method: "operator",
      sessionsClosed: 2,
      passkeysRemoved: 1,
    });
    expect(
      await db.auditEvent.findFirstOrThrow({ where: { action: "WEBAUTHN_REMOVED" } }),
    ).toMatchObject({ actorId: operator.id, fleetId: null });
  });

  it("never acts on the operator's own account, an erased one, or without a reason", async () => {
    const operator = await createPlatformOperator();
    const partner = await createPartner();
    await expect(
      resetAccountPasswordAsOperator(operator.id, operator.id, REASON),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "admin.supportOwnAccount" });
    await expect(resetAccountPasswordAsOperator(operator.id, partner.id, "")).rejects.toMatchObject(
      { code: "INVALID_INPUT" },
    );
    await db.user.update({ where: { id: partner.id }, data: { erasedAt: new Date() } });
    await expect(
      closeAccountAccess(operator.id, partner.id, REASON, { factors: false }),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "admin.supportErased" });
    const manager = await createManager();
    await expect(
      resetAccountPasswordAsOperator(manager.id, partner.id, REASON),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await db.auditEvent.count({ where: { action: "PASSWORD_RESET" } })).toBe(0);
  });

  it("signs an account out everywhere, its second factors too when the telephone is lost", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("lostphone");
    await openSession(elsewhere.userId, elsewhere.fleetId, "token-lost");
    enterActor(elsewhere.userId);
    await db.webAuthnCredential.create({
      data: { userId: elsewhere.userId, credentialId: "on-the-phone", publicKey: "cHVibGlj" },
    });
    await db.totpCredential.create({
      data: {
        userId: elsewhere.userId,
        secret: Uint8Array.from([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
        ]),
        verifiedAt: new Date(),
      },
    });
    expect(
      await closeAccountAccess(operator.id, elsewhere.userId, REASON, { factors: true }),
    ).toEqual({ sessions: 1, passkeys: 1, totp: 1 });
    expect(await platformAccount(operator.id, elsewhere.userId)).toMatchObject({
      openSessions: 0,
      passkeys: 0,
      hasTotp: false,
      mustChangePassword: false,
    });
    const removed = await db.auditEvent.findFirstOrThrow({ where: { action: "WEBAUTHN_REMOVED" } });
    expect(removed).toMatchObject({ actorId: operator.id, reason: REASON, fleetId: null });
    expect(removed.after).toMatchObject({ reason: "lost-device" });
    expect(
      await db.auditEvent.findFirstOrThrow({ where: { action: "TOTP_REMOVED" } }),
    ).toMatchObject({ actorId: operator.id, fleetId: null });
    const closed = await db.auditEvent.findFirstOrThrow({ where: { action: "SESSIONS_CLOSED" } });
    expect(closed.after).toMatchObject({ sessionsClosed: 1, passkeysRemoved: 1, totpRemoved: 1 });
  });

  it("names a verified authenticator on the account the support desk opens", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("has-app");
    expect(await platformAccount(operator.id, elsewhere.userId)).toMatchObject({
      passkeys: 0,
      hasTotp: false,
    });
    enterActor(elsewhere.userId);
    await db.totpCredential.create({
      data: {
        userId: elsewhere.userId,
        secret: Uint8Array.from([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
        ]),
        verifiedAt: new Date(),
      },
    });
    expect(await platformAccount(operator.id, elsewhere.userId)).toMatchObject({
      passkeys: 0,
      hasTotp: true,
    });
  });

  it("sends the password link to an account's address, and says where", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("linked");
    const answer = await sendAccountResetLink(operator.id, elsewhere.userId, REASON);
    expect(answer.email).toBe("linked@example.test");
    expect(await db.passwordReset.count({ where: { userId: elsewhere.userId } })).toBe(1);
    const sentEvent = await db.auditEvent.findFirstOrThrow({
      where: { action: "RESET_LINK_SENT", entityId: elsewhere.userId },
    });
    expect(sentEvent).toMatchObject({ actorId: operator.id, fleetId: null, reason: REASON });
    expect(sentEvent.after).toEqual({ delivered: answer.sent });

    await db.user.update({ where: { id: elsewhere.userId }, data: { isActive: false } });
    await expect(sendAccountResetLink(operator.id, elsewhere.userId, REASON)).rejects.toMatchObject(
      { messageKey: "admin.supportInactive" },
    );

    const handleOnly = await createUser({ role: "PARTNER", username: "handle-only" });
    await expect(sendAccountResetLink(operator.id, handleOnly.id, REASON)).rejects.toMatchObject({
      messageKey: "admin.supportNoEmail",
    });
  });
});

describe("the MFA coverage", () => {
  it("counts the accounts of every fleet, not only the operator's", async () => {
    const operator = await createPlatformOperator();
    await otherFleet("covered-a");
    await otherFleet("covered-b");
    expect(await mfaCoverage(operator.id)).toEqual({ accounts: 3, without: 3 });
  });

  it("does not count a TOTP-only account as uncovered", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("totp-only");
    enterActor(elsewhere.userId);
    await db.totpCredential.create({
      data: {
        userId: elsewhere.userId,
        secret: Uint8Array.from([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
        ]),
        verifiedAt: new Date(),
      },
    });
    const coverage = await mfaCoverage(operator.id);
    expect(coverage.accounts).toBeGreaterThanOrEqual(2);
    expect(coverage.without).toBe(coverage.accounts - 1);
  });
});

describe("the security trail", () => {
  it("lists refusals and resets across fleets, and everything an operator did", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("trail");
    await asOwner(
      `INSERT INTO audit_events (id, action, "entityType", "entityId", "fleetId")
       VALUES (uuidv7(), 'SIGN_IN_FAILED', 'User', ${literal(elsewhere.userId)},
               ${literal(elsewhere.fleetId)}),
              (uuidv7(), 'VIEW', 'Screen', 'today', ${literal(elsewhere.fleetId)})`,
    );
    await asOwner(
      `INSERT INTO audit_events (id, action, "entityType", "entityId", "fleetId", "actorId", reason)
       VALUES (uuidv7(), 'CREATE', 'Revenue', 'books', ${literal(operator.fleetId)},
               ${literal(operator.id)}, NULL),
              (uuidv7(), 'UPDATE', 'Fleet', ${literal(elsewhere.fleetId)},
               ${literal(elsewhere.fleetId)}, ${literal(operator.id)}, 'trial extended')`,
    );
    await unblockAccountSignIn(operator.id, elsewhere.userId, REASON);

    const { events, older } = await platformSecurityEvents(operator.id);
    expect(older).toBeNull();
    // The operator's own book-keeping in a fleet is not the platform's act;
    // what it did to another fleet's writing is.
    expect(events.map((event) => event.action).sort()).toEqual([
      "SIGN_IN_FAILED",
      "SIGN_IN_UNBLOCKED",
      "UPDATE",
    ]);
    const failed = events.find((event) => event.action === "SIGN_IN_FAILED");
    expect(failed).toMatchObject({ fleetName: "Fleet trail", subjectName: "Owner trail" });
    const newest = events[0]!;
    expect(
      (await platformSecurityEvents(operator.id, newest.occurredAt)).events,
    ).not.toContainEqual(expect.objectContaining({ id: newest.id }));
    const manager = await createManager();
    await expect(platformSecurityEvents(manager.id)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

describe("the trail's pages", () => {
  it("says where the next page starts while a page is full, and not after", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("pages");
    await asOwner(
      `INSERT INTO audit_events (id, action, "entityType", "entityId", "fleetId", "occurredAt")
       SELECT uuidv7(), 'SIGN_IN_FAILED', 'User', ${literal(elsewhere.userId)},
              ${literal(elsewhere.fleetId)}, now() - make_interval(secs => n)
         FROM generate_series(1, 55) AS n`,
    );
    const first = await platformSecurityEvents(operator.id);
    expect(first.events).toHaveLength(50);
    expect(first.older).toEqual(first.events.at(-1)?.occurredAt);
    const second = await platformSecurityEvents(operator.id, first.older);
    expect(second.events).toHaveLength(5);
    expect(second.older).toBeNull();
  });
});

describe("the console's live security pressure", () => {
  it("counts the last hour's signals across every fleet", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("pressure");
    const now = new Date("2026-10-17T12:00:00.000Z");
    await asOwner(
      `INSERT INTO audit_events (id, action, "entityType", "entityId", "fleetId", "occurredAt")
       VALUES (uuidv7(), 'SIGN_IN_FAILED', 'User', ${literal(elsewhere.userId)},
               ${literal(elsewhere.fleetId)}, timestamptz '2026-10-17 12:00:00+00'),
              (uuidv7(), 'MFA_FAILED', 'User', ${literal(elsewhere.userId)},
               ${literal(elsewhere.fleetId)}, timestamptz '2026-10-17 12:00:00+00'),
              (uuidv7(), 'AUTHORIZATION_DENIED', 'User', ${literal(elsewhere.userId)},
               ${literal(elsewhere.fleetId)}, timestamptz '2026-10-17 12:00:00+00'),
              (uuidv7(), 'EXPORT', 'Fleet', ${literal(elsewhere.fleetId)},
               ${literal(elsewhere.fleetId)}, timestamptz '2026-10-17 12:00:00+00'),
              (uuidv7(), 'SIGN_IN_FAILED', 'User', ${literal(elsewhere.userId)},
               ${literal(elsewhere.fleetId)}, timestamptz '2026-10-17 10:00:00+00')`,
    );
    expect(await platformSecurityPressure(operator.id, now)).toEqual({
      windowHours: 1,
      signInFailed: 1,
      mfaFailed: 1,
      authorizationDenied: 1,
      exports: 1,
    });
    const manager = await createManager();
    await expect(platformSecurityPressure(manager.id, now)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

describe("the platform's state", () => {
  it("names the last migration and counts what the platform holds", async () => {
    const operator = await createPlatformOperator();
    const status = await platformStatus(operator.id);
    // The newest folder on disk, which the suite's database has applied.
    const folders = (
      await readdir(new URL("../../../database/prisma/migrations", import.meta.url))
    ).filter((name) => /^\d{14}_/.test(name));
    expect(status.lastMigration).toBe(folders.sort().at(-1));
    expect(status.migrationsApplied).toBeGreaterThan(30);
    expect(status.migrationsUnfinished).toBe(0);
    expect(status.databaseBytes).toBeGreaterThan(0);
    expect(status.accounts).toBeGreaterThanOrEqual(1);
    expect(status.backup).toBeNull();
  });

  it("gives each scheduled job its last success, and how many of its runs are failing", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("jobs");
    await asOwner(
      `INSERT INTO platform_job_runs ("jobName", "lastSucceededAt", "lastSucceededSlotAt")
       VALUES ('purge-sessions', '2026-10-16T21:00:00Z', '2026-10-16T21:00:00Z')
       ON CONFLICT ("jobName") DO UPDATE
         SET "lastSucceededAt" = EXCLUDED."lastSucceededAt",
             "lastSucceededSlotAt" = EXCLUDED."lastSucceededSlotAt"`,
    );
    await asOwner(
      `INSERT INTO scheduler_runs
         ("fleetId", "jobName", "failedAttempts", "lastFailedAt", "failedSlotAt", "nextAttemptAt")
       VALUES (${literal(elsewhere.fleetId)}, 'weekly-digest', 2, '2026-10-16T20:00:00Z',
               '2026-10-16T20:00:00Z', '2026-10-16T21:00:00Z')`,
    );
    const { jobs } = await platformStatus(operator.id);
    expect(jobs.find((job) => job.jobName === "purge-sessions")).toMatchObject({
      lastSucceededAt: new Date("2026-10-16T21:00:00Z"),
      failing: 0,
    });
    expect(jobs.find((job) => job.jobName === "weekly-digest")).toEqual({
      jobName: "weekly-digest",
      lastSucceededAt: null,
      lastFailedAt: new Date("2026-10-16T20:00:00Z"),
      failing: 1,
    });
  });

  it("mails the operator a test, and says so when the operator has no address", async () => {
    const operator = await createPlatformOperator();
    expect(await sendOperatorTestMail(operator.id)).toMatchObject({
      email: "operator@test.local",
    });
    const handleOnly = await createUser({ role: "PARTNER", username: "handle-operator" });
    await asOwner(`INSERT INTO platform_operators ("userId") VALUES (${literal(handleOnly.id)})`);
    await expect(sendOperatorTestMail(handleOnly.id)).rejects.toMatchObject({
      messageKey: "admin.testMailNoEmail",
    });
    const manager = await createManager();
    await expect(sendOperatorTestMail(manager.id)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("reads the backup heartbeat when there is one, and nothing from anything else", async () => {
    const folder = await mkdtemp(join(tmpdir(), "mtm-backup-status-"));
    const file = join(folder, "last-success");
    try {
      expect(await lastBackup(file)).toBeNull();
      await writeFile(
        file,
        '{"at":"2026-10-16T21:19:36Z","dump":"mytaximanager-x.dump.age","objects":3,"bytes":364341}\n',
      );
      expect(await lastBackup(file)).toEqual({
        at: new Date("2026-10-16T21:19:36Z"),
        dump: "mytaximanager-x.dump.age",
        objects: 3,
        bytes: 364341,
      });
      await writeFile(file, '{"at":"2026-10-16T21:19:36Z","dump":"older.dump.age","objects":0}');
      expect(await lastBackup(file)).toMatchObject({ dump: "older.dump.age", bytes: null });
      await writeFile(file, '{"at":"yesterday","dump":"x","objects":0}');
      expect(await lastBackup(file)).toBeNull();
      await writeFile(file, '{"at":"2026-10-16T21:19:36Z","dump":"x","objects":-1}');
      expect(await lastBackup(file)).toBeNull();
      await writeFile(file, "null");
      expect(await lastBackup(file)).toBeNull();
      await writeFile(file, "not json");
      expect(await lastBackup(file)).toBeNull();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("the roster", () => {
  it("names and removes operators, with a reason, never the last one", async () => {
    const operator = await createPlatformOperator();
    const manager = await createManager("second@test.local");
    expect(await grantOperator(operator.id, "SECOND@test.local", REASON)).toEqual({
      userId: manager.id,
      alreadyOperator: false,
    });
    expect(await grantOperator(operator.id, "second@test.local", REASON)).toMatchObject({
      alreadyOperator: true,
    });
    expect((await operatorRoster(manager.id)).map((entry) => entry.userId)).toEqual([
      operator.id,
      manager.id,
    ]);

    await revokeOperator(manager.id, operator.id, REASON);
    await expect(revokeOperator(manager.id, manager.id, REASON)).rejects.toMatchObject({
      messageKey: "admin.operatorLast",
    });
    await expect(grantOperator(manager.id, "nobody@test.local", REASON)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(grantOperator(manager.id, "   ", REASON)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const third = await createPartner("third@test.local");
    await grantOperator(manager.id, "third@test.local", REASON);
    await revokeOperator(manager.id, third.id, REASON);
    await expect(revokeOperator(manager.id, third.id, REASON)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(operatorRoster(operator.id)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    expect(
      await db.auditEvent.findMany({
        where: { action: { in: ["OPERATOR_GRANTED", "OPERATOR_REVOKED"] } },
        select: { action: true, entityId: true, reason: true, fleetId: true },
        orderBy: { occurredAt: "asc" },
      }),
    ).toEqual([
      { action: "OPERATOR_GRANTED", entityId: manager.id, reason: REASON, fleetId: null },
      { action: "OPERATOR_REVOKED", entityId: operator.id, reason: REASON, fleetId: null },
      { action: "OPERATOR_GRANTED", entityId: third.id, reason: REASON, fleetId: null },
      { action: "OPERATOR_REVOKED", entityId: third.id, reason: REASON, fleetId: null },
    ]);
  });

  it("refuses an account that cannot sign in, and anyone who does not run the platform", async () => {
    const operator = await createPlatformOperator();
    const partner = await createPartner("asleep@test.local");
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });
    await expect(grantOperator(operator.id, "asleep@test.local", REASON)).rejects.toMatchObject({
      messageKey: "admin.operatorInactive",
    });
    await expect(grantOperator(partner.id, "operator@test.local", REASON)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

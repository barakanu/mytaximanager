import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, type PrismaClient } from "@mtm/database";
import {
  attemptBackupWrite,
  BackupRoleRefused,
  executeAsOwner,
  provisionBackupRole,
} from "@mtm/database/owner";
import {
  asOwner,
  createManager,
  db,
  ownerConnectionString,
  resetDatabase,
} from "./support/helpers";

/**
 * The role `pg_dump` runs as in the backup service.
 *
 * Roles belong to the cluster, not the database, and parallel checkouts share
 * one development cluster: the role is named after this suite's database so no
 * two suites contend for it, and it is dropped afterwards.
 */

let role: string;
let backupUrl: string;
let backup: PrismaClient | undefined;
let closeBackup: (() => Promise<void>) | undefined;

beforeAll(async () => {
  await resetDatabase();
  await createManager();
  const [row] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  role = `${row!.name}_backup`;
  const url = new URL(ownerConnectionString());
  url.username = role;
  url.password = `backup-${randomBytes(12).toString("hex")}`;
  backupUrl = url.toString();
});

afterAll(async () => {
  await closeBackup?.();
  await executeAsOwner(
    ownerConnectionString(),
    `DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
         EXECUTE format('DROP OWNED BY %I', '${role}');
         EXECUTE format('DROP ROLE %I', '${role}');
       END IF;
     END $$`,
  );
});

describe("the backup role", () => {
  it("reads every row, in sessions that start read-only", async () => {
    await expect(provisionBackupRole(ownerConnectionString(), backupUrl)).resolves.toMatchObject({
      role,
    });
    // Twice: the migrate image provisions on every deploy.
    await provisionBackupRole(ownerConnectionString(), backupUrl);
    ({ prisma: backup, close: closeBackup } = createPrismaClient(backupUrl));

    const [users] = await backup.$queryRawUnsafe<{ count: bigint }[]>(
      "SELECT count(*) AS count FROM users",
    );
    expect(Number(users!.count)).toBe(1);
    const [setting] = await backup.$queryRawUnsafe<{ default_transaction_read_only: string }[]>(
      "SHOW default_transaction_read_only",
    );
    expect(setting!.default_transaction_read_only).toBe("on");
  });

  it("reads every fleet's rows the way pg_dump does, with row-level security off", async () => {
    const countFleets = () =>
      backup!.$transaction(async (tx) => {
        // `pg_dump` sets this, and fails a table whose policies would filter it
        // rather than dump part of it.
        await tx.$executeRawUnsafe("SET LOCAL row_security = off");
        return tx.$queryRawUnsafe<{ count: bigint }[]>("SELECT count(*) AS count FROM fleets");
      });
    const [before] = await countFleets();
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (gen_random_uuid(), 'Another fleet', 'ACTIVE')`,
    );
    // Fleets are kept across a reset: a file earlier on this worker may have
    // opened one. What this proves is that the dump sees the one just added
    // as well as every one already there.
    const [fleets] = await countFleets();
    expect(Number(fleets!.count)).toBe(Number(before!.count) + 1);
  });

  it("cannot write a row, truncate a table or disable a trigger, even when it asks to write", async () => {
    await expect(attemptBackupWrite(backupUrl, "DELETE FROM users")).rejects.toThrow(
      /permission denied/i,
    );
    await expect(attemptBackupWrite(backupUrl, "TRUNCATE ledger_entries")).rejects.toThrow(
      /permission denied|must be owner/i,
    );
    await expect(
      attemptBackupWrite(backupUrl, "ALTER TABLE ledger_entries DISABLE TRIGGER ALL"),
    ).rejects.toThrow(/must be owner/i);
  });

  it("refuses to be the owner, another role in use, passwordless or elsewhere", async () => {
    await expect(
      provisionBackupRole(ownerConnectionString(), ownerConnectionString()),
    ).rejects.toBeInstanceOf(BackupRoleRefused);
    await expect(provisionBackupRole(ownerConnectionString(), backupUrl, [role])).rejects.toThrow(
      /another purpose/,
    );
    const noPassword = new URL(backupUrl);
    noPassword.password = "";
    await expect(
      provisionBackupRole(ownerConnectionString(), noPassword.toString()),
    ).rejects.toThrow(/no password/);
    const elsewhere = new URL(backupUrl);
    elsewhere.pathname = "/another_database";
    await expect(
      provisionBackupRole(ownerConnectionString(), elsewhere.toString()),
    ).rejects.toThrow(/points at/);
  });
});

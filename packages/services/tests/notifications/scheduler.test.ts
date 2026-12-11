import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_FLEET_ID, type SessionAdvisoryLock } from "@mtm/database";
import {
  SCHEDULER_LOCK_KEY,
  recordSchedulerFailure,
  recordSchedulerSuccess,
  schedulerJobStates,
  tryHoldSchedulerLock,
} from "../../src/notifications/scheduler";
import { db, resetDatabase } from "../support/helpers";

/**
 * What the worker remembers between runs, and the lock that keeps it alone.
 *
 * The decisions are unit-tested in `apps/worker`. These prove the two things
 * only a real database can: that the state survives the round trip with the
 * shape the CHECK constraints demand, and that a second worker on the same
 * database really is kept out — on the application role, which holds no
 * privilege beyond reading and writing rows.
 */

beforeEach(resetDatabase);

const held: SessionAdvisoryLock[] = [];

afterEach(async () => {
  await Promise.all(held.splice(0).map((lock) => lock.release()));
});

describe("scheduler state", () => {
  const slot = new Date("2026-09-14T07:00:00Z");

  it("records a failure before any success, then clears it on success", async () => {
    await recordSchedulerFailure("weekly-digest", {
      slotAt: slot,
      attempts: 2,
      nextAttemptAt: new Date("2026-09-14T07:03:00Z"),
      failedAt: new Date("2026-09-14T07:01:00Z"),
      error: "DeliveryIncompleteError",
    });
    const key = `fleet:${LEGACY_FLEET_ID}:weekly-digest`;
    expect((await schedulerJobStates()).get(key)).toEqual({
      lastSucceededSlotAt: null,
      failedSlotAt: slot,
      failedAttempts: 2,
      nextAttemptAt: new Date("2026-09-14T07:03:00Z"),
    });

    await recordSchedulerSuccess("weekly-digest", slot, new Date("2026-09-14T07:03:02Z"));
    expect((await schedulerJobStates()).get(key)).toEqual({
      lastSucceededSlotAt: slot,
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });

    // The failure stays visible as history.
    const row = await db.schedulerRun.findUniqueOrThrow({
      where: { fleetId_jobName: { fleetId: LEGACY_FLEET_ID, jobName: "weekly-digest" } },
    });
    expect(row.lastError).toBe("DeliveryIncompleteError");
    expect(row.lastSucceededAt).toEqual(new Date("2026-09-14T07:03:02Z"));
  });

  it("refuses a run of failures that names no slot to retry", async () => {
    await expect(
      db.$executeRaw`
        INSERT INTO scheduler_runs ("jobName", "failedAttempts", "nextAttemptAt")
        VALUES ('weekly-digest', 3, now())
      `,
    ).rejects.toThrow(/scheduler_runs_failure_is_whole/);
  });

  it("refuses a success with no slot, which no catch-up could read", async () => {
    await expect(
      db.$executeRaw`
        INSERT INTO scheduler_runs ("jobName", "lastSucceededAt") VALUES ('weekly-digest', now())
      `,
    ).rejects.toThrow(/scheduler_runs_success_is_whole/);
  });
});

describe("the scheduler lock", () => {
  async function hold(onLost: (reason: Error) => void = () => undefined, heartbeatMs?: number) {
    const lock = await tryHoldSchedulerLock(onLost, heartbeatMs ? { heartbeatMs } : {});
    if (lock) held.push(lock);
    return lock;
  }

  it("admits one worker and keeps the second out until the first lets go", async () => {
    const first = await hold();
    expect(first).not.toBeNull();

    expect(await hold()).toBeNull();

    await first!.release();
    held.splice(held.indexOf(first!), 1);
    expect(await hold()).not.toBeNull();
  });

  it("is an advisory lock the application role holds on its own connection", async () => {
    await hold();
    const [row] = await db.$queryRaw<{ holders: bigint; role: string }[]>`
      SELECT count(*) AS holders, max(a.usename) AS role
      FROM pg_locks l
      JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory'
        AND l.granted
        AND ((l.classid::bigint << 32) | l.objid::bigint) = ${SCHEDULER_LOCK_KEY}
        AND a.application_name = 'mtm-advisory-lock'
    `;
    expect(Number(row!.holders)).toBe(1);
    const [me] = await db.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
    expect(row!.role).toBe(me!.role);
  });

  it("reports the lock lost when its connection is killed, and frees it for a successor", async () => {
    const reasons: Error[] = [];
    const first = await hold((reason) => reasons.push(reason), 100);
    expect(first).not.toBeNull();

    // What a database restart or a dropped network does to the session.
    const terminated = await db.$queryRaw<{ terminated: boolean }[]>`
      SELECT pg_terminate_backend(pid) AS terminated
      FROM pg_stat_activity
      WHERE application_name = 'mtm-advisory-lock' AND pid <> pg_backend_pid()
    `;
    expect(terminated.map((row) => row.terminated)).toEqual([true]);

    await vi.waitFor(() => expect(reasons).not.toHaveLength(0));
    expect(reasons).toHaveLength(1);

    // Releasing a lost lock is harmless, and the lock is free again.
    await first!.release();
    expect(await hold()).not.toBeNull();
  });

  it("is ended by the server once its holder stops answering, and freed for a successor", async () => {
    const reasons: Error[] = [];
    // A heartbeat far away is what a frozen process looks like from the server:
    // a socket that stays open and says nothing.
    const frozen = await tryHoldSchedulerLock((reason) => reasons.push(reason), {
      heartbeatMs: 3_600_000,
      idleSessionTimeoutMs: 300,
    });
    expect(frozen).not.toBeNull();
    held.push(frozen!);

    await vi.waitFor(() => expect(reasons).not.toHaveLength(0), { timeout: 5_000 });
    expect(await hold()).not.toBeNull();
  });

  it("says which variable is missing rather than connecting anywhere", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    await expect(tryHoldSchedulerLock(() => undefined)).rejects.toThrow(/DATABASE_URL/);
  });

  it("rejects, rather than reporting the lock taken, when the database is unreachable", async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.port = "1";
    vi.stubEnv("DATABASE_URL", url.toString());
    await expect(tryHoldSchedulerLock(() => undefined)).rejects.toMatchObject({
      code: "ECONNREFUSED",
    });
  });
});

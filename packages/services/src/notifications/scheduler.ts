import {
  currentFleetId,
  disconnectPrisma,
  prisma,
  tryAcquireSessionAdvisoryLock,
  type SessionAdvisoryLock,
} from "@mtm/database";

/**
 * What the worker remembers between runs, and the lock that makes it the only
 * worker.
 *
 * The decisions — which slot is due, how long to back off, when catching up is
 * no longer worth it — are pure and live in `apps/worker/src/schedule.ts`.
 * This module only persists their inputs and outcomes, so a restart resumes
 * where the previous process stopped instead of re-sending or forgetting.
 *
 * Fleet jobs are keyed `fleet:<fleetId>:<jobName>` in `scheduler_runs`.
 * Platform purges are keyed `platform:<jobName>` in `platform_job_runs`.
 */

/** Where one job stands. Instants are slots: when the job was due, not when it ran. */
export interface SchedulerJobState {
  /** The most recent slot a run succeeded for. */
  readonly lastSucceededSlotAt: Date | null;
  /** The slot the current run of failures belongs to. */
  readonly failedSlotAt: Date | null;
  readonly failedAttempts: number;
  /** Not retried before this instant. */
  readonly nextAttemptAt: Date | null;
}

const PLATFORM_JOBS = new Set(["purge-sessions", "purge-ephemera", "purge-object-deletions"]);

type ParsedJobKey =
  | { readonly kind: "fleet"; readonly fleetId: string; readonly jobName: string }
  | { readonly kind: "platform"; readonly jobName: string };

/**
 * Accepts the runner's state key, or a bare job name from older callers /
 * tests (resolved to the active fleet or to the platform table).
 */
function parseSchedulerJobKey(jobKey: string): ParsedJobKey {
  if (jobKey.startsWith("fleet:")) {
    const rest = jobKey.slice("fleet:".length);
    const slash = rest.indexOf(":");
    if (slash > 0) {
      return {
        kind: "fleet",
        fleetId: rest.slice(0, slash),
        jobName: rest.slice(slash + 1),
      };
    }
  }
  if (jobKey.startsWith("platform:")) {
    return { kind: "platform", jobName: jobKey.slice("platform:".length) };
  }
  if (PLATFORM_JOBS.has(jobKey)) {
    return { kind: "platform", jobName: jobKey };
  }
  const fleetId = currentFleetId();
  if (!fleetId) {
    throw new Error(`Scheduler job key ${jobKey} needs an active fleet`);
  }
  return {
    kind: "fleet",
    fleetId,
    jobName: jobKey,
  };
}

function schedulerStateKey(parsed: ParsedJobKey): string {
  return parsed.kind === "platform"
    ? `platform:${parsed.jobName}`
    : `fleet:${parsed.fleetId}:${parsed.jobName}`;
}

function stateOf(row: {
  lastSucceededSlotAt: Date | null;
  failedSlotAt: Date | null;
  failedAttempts: number;
  nextAttemptAt: Date | null;
}): SchedulerJobState {
  return {
    lastSucceededSlotAt: row.lastSucceededSlotAt,
    failedSlotAt: row.failedSlotAt,
    failedAttempts: row.failedAttempts,
    nextAttemptAt: row.nextAttemptAt,
  };
}

export async function schedulerJobStates(): Promise<ReadonlyMap<string, SchedulerJobState>> {
  // Fleet rows via SECURITY DEFINER: after clearFleet the worker has no GUC,
  // and RLS on scheduler_runs would otherwise hide every fleet but one.
  const [fleetRows, platformRows] = await Promise.all([
    prisma.$queryRaw<
      {
        fleetId: string;
        jobName: string;
        lastSucceededSlotAt: Date | null;
        failedSlotAt: Date | null;
        failedAttempts: number;
        nextAttemptAt: Date | null;
      }[]
    >`SELECT * FROM all_scheduler_run_states()`,
    prisma.platformJobRun.findMany(),
  ]);
  const map = new Map<string, SchedulerJobState>();
  for (const row of fleetRows) {
    map.set(
      schedulerStateKey({ kind: "fleet", fleetId: row.fleetId, jobName: row.jobName }),
      stateOf(row),
    );
  }
  for (const row of platformRows) {
    map.set(schedulerStateKey({ kind: "platform", jobName: row.jobName }), stateOf(row));
  }
  return map;
}

/**
 * Records that a slot is done, and clears any failures that led up to it.
 *
 * `lastError` and `lastFailedAt` are kept: they are history, and "it failed
 * twice before it went through" is worth being able to see.
 */
/** Writes a run row for a platform job or a fleet job, same shape either way. */
async function upsertSchedulerRun(
  jobKey: string,
  state: Record<string, Date | number | string | null>,
): Promise<void> {
  const parsed = parseSchedulerJobKey(jobKey);
  if (parsed.kind === "platform") {
    await prisma.platformJobRun.upsert({
      where: { jobName: parsed.jobName },
      create: { jobName: parsed.jobName, ...state },
      update: state,
    });
    return;
  }
  await prisma.schedulerRun.upsert({
    where: { fleetId_jobName: { fleetId: parsed.fleetId, jobName: parsed.jobName } },
    create: { fleetId: parsed.fleetId, jobName: parsed.jobName, ...state },
    update: state,
  });
}

export async function recordSchedulerSuccess(
  jobKey: string,
  slotAt: Date,
  finishedAt: Date = new Date(),
): Promise<void> {
  await upsertSchedulerRun(jobKey, {
    lastSucceededAt: finishedAt,
    lastSucceededSlotAt: slotAt,
    failedSlotAt: null,
    failedAttempts: 0,
    nextAttemptAt: null,
  });
}

export interface SchedulerFailure {
  readonly slotAt: Date;
  /** Consecutive failures for this slot, this one included. */
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly failedAt: Date;
  /** An error class name. Never a message: messages carry addresses. */
  readonly error: string;
}

export async function recordSchedulerFailure(
  jobKey: string,
  failure: SchedulerFailure,
): Promise<void> {
  await upsertSchedulerRun(jobKey, {
    failedSlotAt: failure.slotAt,
    failedAttempts: failure.attempts,
    nextAttemptAt: failure.nextAttemptAt,
    lastFailedAt: failure.failedAt,
    lastError: failure.error.slice(0, 200),
  });
}

/**
 * Fleets that still receive scheduled reminders and digests.
 *
 * Suspended fleets keep their books readable but do not get write nudges.
 */
export async function listSchedulableFleets(): Promise<readonly { id: string }[]> {
  // SECURITY DEFINER: the worker has no forged actor, and fleets RLS would
  // otherwise hide every row when neither GUC is set.
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT x.id FROM schedulable_fleet_ids() AS x(id)
  `;
  return rows;
}

/**
 * Closes this process's database pool, for a worker on its way out.
 *
 * Here rather than imported from `@mtm/database` by the worker, which reaches
 * the database only through this package.
 */
export function closeDatabase(): Promise<void> {
  return disconnectPrisma();
}

/**
 * The key every worker contends for: "mtm-work" read as a 64-bit integer, so
 * it can be recognised in `pg_locks` without a lookup table.
 *
 * Written as `BigInt(…)` rather than as a `…n` literal for the reason given
 * beside `CLOSING_LOCK_KEY` in `closing.ts`: static analysis has no type for a
 * BigInt literal, and read every use of the constant as `undefined`.
 */
export const SCHEDULER_LOCK_KEY = BigInt("0x6d746d2d776f726b");

/**
 * Becomes the worker that runs the schedule, if no other process is.
 *
 * Resolves to `null` when another session holds the lock. `onLost` is called
 * once if the lock is lost later — the connection dropped or stopped
 * answering — after which another worker may take over at any moment, so the
 * caller must stop scheduling.
 *
 * Connects as the application role (`DATABASE_URL`); advisory locks need no
 * privilege beyond CONNECT.
 */
export async function tryHoldSchedulerLock(
  onLost: (reason: Error) => void,
  options: { heartbeatMs?: number; idleSessionTimeoutMs?: number } = {},
): Promise<SessionAdvisoryLock | null> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  return tryAcquireSessionAdvisoryLock({
    connectionString,
    key: SCHEDULER_LOCK_KEY,
    onLost,
    ...(options.heartbeatMs ? { heartbeatMs: options.heartbeatMs } : {}),
    ...(options.idleSessionTimeoutMs ? { idleSessionTimeoutMs: options.idleSessionTimeoutMs } : {}),
  });
}

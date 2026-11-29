/**
 * Long-running scheduler: the wiring.
 *
 * Runs as its own process on the server, deliberately not on a serverless
 * platform: the schedule must fire on a machine whose clock is right, and a
 * cold start is not an acceptable reason to skip a day. The server's time zone
 * does not matter: every fleet job is computed in that fleet's own zone
 * (`schedule.ts`); platform purges run in UTC.
 *
 * This file hands the real world to `worker.ts` — the environment, the
 * database's lock and state, the jobs as `@mtm/services` runs them, the
 * heartbeat file and the dead-man switch, the process's exit — and starts it.
 * `worker.ts` is the boot and the stop, `runner.ts` what happens when a job
 * runs, `schedule.ts` when it is due.
 *
 * Logs are single-line JSON so a deployment can grep them without a log stack,
 * each one dated and levelled by `log` from `@mtm/platform/observability` and written to
 * the stream its level names. An unexpected failure is one line written by
 * `captureException`, marked `reported: true`. Every tick touches
 * WORKER_HEARTBEAT_FILE (the image's HEALTHCHECK) and, when
 * WORKER_HEALTHCHECK_URL is set, pings a dead-man switch (`liveness.ts`).
 */

import { config } from "dotenv";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { captureException, log } from "@mtm/platform/observability";
import { initObservability } from "@mtm/platform/observability/node";
import {
  assertObjectDeletionsDraining,
  closeDatabase,
  fleetMayWrite,
  fleetSettings,
  listSchedulableFleets,
  operatingTerms,
  purgeExpiredEmailVerifications,
  purgeExpiredPasswordResets,
  purgeExpiredSessions,
  purgeExpiredSignInAttempts,
  purgeExpiredUploadTickets,
  purgeExpiredWebAuthnState,
  purgeOldNotificationDeliveries,
  recordSchedulerFailure,
  recordSchedulerSuccess,
  remindBilling,
  remindMissingRevenue,
  remindOverdueDebts,
  remindFleetAttention,
  retryPendingObjectDeletions,
  schedulerJobStates,
  sendWeeklyDigest,
  tryHoldSchedulerLock,
} from "@mtm/services";
import { guardedFetch, httpEgressAllowlist, refuseUnsafeStart } from "@mtm/services/environment";
import { clearFleet, enterFleet } from "@mtm/services/fleet-binding";
import { Liveness } from "./liveness";
import type { JobHandler } from "./runner";
import {
  OPERATIONAL_FLEET_JOBS,
  buildFleetSchedule,
  buildPlatformSchedule,
  type JobName,
  type ScheduledJob,
} from "./schedule";
import { createWorker, type LoadedSchedule } from "./worker";

// A developer's `.env`, at the repository root. In the image `main.js` sits at
// `/app/main.js`, so this names `/.env`, which is absent — and `quiet` keeps
// that silent — because compose hands the process each variable it reads by
// name (`environment:` in docker-compose.yml; the worker has no `env_file`).
config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });

/** How many times to retry reading operating terms before giving up. */
const BOOT_ATTEMPTS = 12;
/** Pause between boot retries when Postgres is not yet ready. */
const BOOT_RETRY_MS = 5_000;
/** How often a standby asks for the lock again. */
const STANDBY_POLL_MS = 15_000;
/** How often a standby says, in the log, that it still is one. */
const STANDBY_REMINDER_MS = 10 * 60_000;
/**
 * How long a stop waits for a job that is already running.
 *
 * Docker sends SIGTERM and then SIGKILL ten seconds later, so this has to fit
 * inside that. A job cut off here is not lost: it recorded no success, so the
 * next process runs it again, and a reminder's recipients who were already
 * reached are skipped.
 */
const SHUTDOWN_GRACE_MS = 8_000;
/** Success pings to WORKER_HEALTHCHECK_URL at most this often; failures at once. */
const PING_EVERY_MS = 5 * 60_000;
const PING_TIMEOUT_MS = 10_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Enter the job's fleet (when it has one) before the service reads the books. */
function forFleet(
  run: (day: Parameters<typeof remindMissingRevenue>[0]) => Promise<unknown>,
): JobHandler {
  return async (slot, job) => {
    if (job.fleetId) {
      enterFleet(job.fleetId);
    } else {
      clearFleet();
    }
    return run(slot.day);
  };
}

/**
 * Each job receives the slot it runs for; the reminders are about that slot's
 * day. The three purges of `purge-ephemera` run in sequence: a failure in one
 * runs the earlier ones again on the retry, which is harmless because each is
 * a delete of what has expired.
 */
const HANDLERS: Record<JobName, JobHandler> = {
  "remind-missing-revenue": forFleet((day) => remindMissingRevenue(day)),
  "remind-overdue-debts": forFleet((day) => remindOverdueDebts(day)),
  "remind-fleet-attention": forFleet((day) => remindFleetAttention(day)),
  "remind-billing": forFleet((day) => remindBilling(day)),
  "weekly-digest": forFleet((day) => sendWeeklyDigest(day)),
  "purge-sessions": async () => {
    clearFleet();
    return purgeExpiredSessions();
  },
  "purge-ephemera": async () => {
    clearFleet();
    return {
      signInAttempts: await purgeExpiredSignInAttempts(),
      uploadTickets: await purgeExpiredUploadTickets(),
      notificationDeliveries: await purgeOldNotificationDeliveries(),
      webAuthnState: await purgeExpiredWebAuthnState(),
      passwordResets: await purgeExpiredPasswordResets(),
      emailVerifications: await purgeExpiredEmailVerifications(),
    };
  },
  // A pass the store refused, or one that leaves a deletion stuck, is a failed
  // run: recorded, retried and reported rather than logged as done.
  "purge-object-deletions": async () => {
    clearFleet();
    return assertObjectDeletionsDraining(await retryPendingObjectDeletions());
  },
};

/** Every trial/active fleet's reminders, plus the one set of platform purges. */
async function loadMultiFleetSchedule(): Promise<LoadedSchedule> {
  const fleets = await listSchedulableFleets();
  const jobs: ScheduledJob[] = [...buildPlatformSchedule("UTC")];
  let firstZone = "UTC";
  for (const [index, fleet] of fleets.entries()) {
    enterFleet(fleet.id);
    const [terms, settings, mayWrite] = await Promise.all([
      operatingTerms({ fresh: true, fleetId: fleet.id }),
      fleetSettings({ fresh: true, fleetId: fleet.id }),
      fleetMayWrite(fleet.id),
    ]);
    if (index === 0) firstZone = terms.timeZone;
    const fleetJobs = buildFleetSchedule(terms, settings, fleet.id);
    // An expired trial still gets billing nudges; write reminders and the
    // digest wait until writing is open again.
    jobs.push(
      ...(mayWrite ? fleetJobs : fleetJobs.filter((job) => !OPERATIONAL_FLEET_JOBS.has(job.name))),
    );
  }
  clearFleet();
  return { terms: { timeZone: firstZone }, schedule: jobs };
}

const worker = createWorker({
  prepare: async () => {
    // Before anything connects, the same gate the web server holds: the
    // owner's password in this process, or an insecure setting, is a
    // deployment mistake to stop on (the image sets the MTM_REFUSE_* flags).
    refuseUnsafeStart();
    await initObservability({ service: "mtm-worker" });
  },
  acquire: tryHoldSchedulerLock,
  loadSchedule: loadMultiFleetSchedule,
  store: {
    load: schedulerJobStates,
    recordSuccess: recordSchedulerSuccess,
    recordFailure: recordSchedulerFailure,
  },
  handlers: HANDLERS,
  liveness: new Liveness({
    heartbeatFile: process.env.WORKER_HEARTBEAT_FILE || undefined,
    pingUrl: process.env.WORKER_HEALTHCHECK_URL || undefined,
    pingEveryMs: PING_EVERY_MS,
    now: Date.now,
    writeFile: (path, contents) => writeFile(path, contents),
    ping: async (url, body) => {
      // Dead-man host comes from WORKER_HEALTHCHECK_URL; nothing else may be reached.
      // Its scheme is the operator's too: a monitor on a private network is http.
      const healthHost = (() => {
        const configured = process.env.WORKER_HEALTHCHECK_URL?.trim();
        if (!configured) return [];
        try {
          return [new URL(configured).hostname];
        } catch {
          return [];
        }
      })();
      const response = await guardedFetch(
        httpEgressAllowlist(healthHost),
        fetch,
        healthHost,
      )(url, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      });
      return response.ok;
    },
    log,
  }),
  close: closeDatabase,
  exit: (code) => process.exit(code),
  log,
  capture: captureException,
  sleep,
  // The worker's one reading of the clock; everything below `createWorker`
  // is handed this and never reads its own.
  now: () => new Date(),
  timing: {
    bootAttempts: BOOT_ATTEMPTS,
    bootRetryMs: BOOT_RETRY_MS,
    standbyPollMs: STANDBY_POLL_MS,
    standbyReminderMs: STANDBY_REMINDER_MS,
    shutdownGraceMs: SHUTDOWN_GRACE_MS,
  },
});

void worker.start();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => void worker.stop(signal));
}

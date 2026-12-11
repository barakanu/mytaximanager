/**
 * Waiting to become the one worker.
 *
 * A second worker on the same database would send every reminder twice, so
 * scheduling starts only once the process holds the scheduler lock. A process
 * that finds it taken does not exit: it waits as a standby and asks again.
 *
 * Waiting rather than exiting because the second process is usually not a
 * mistake but a deployment in progress — the new container starts while the
 * old one is still finishing a job — and because under `restart:
 * unless-stopped` an exit would become a restart loop that looks, in every
 * dashboard, exactly like a crash. A standby logs that it is one, and takes
 * over within one poll of the holder going away.
 */

import { errorName } from "@mtm/domain/errors";
import type { Log } from "@mtm/platform/observability";

export interface Leadership {
  release(): Promise<void>;
}

export interface LeadershipOptions<L extends Leadership> {
  /** Resolves the lock, null when another process holds it; rejects when unreachable. */
  readonly acquire: () => Promise<L | null>;
  readonly log: Log;
  readonly sleep: (ms: number) => Promise<void>;
  /** Checked between attempts; true gives up and resolves null. */
  readonly shouldStop: () => boolean;
  /** Between asks while another process holds the lock. */
  readonly standbyPollMs: number;
  /** Between asks while the database cannot be reached. */
  readonly unreachableRetryMs: number;
  /** Repeats the standby line this often, so a long wait is visibly still one. */
  readonly standbyReminderMs: number;
  /** Milliseconds since the epoch: when the standby started, and when it last said so. */
  readonly now: () => number;
}

export async function acquireLeadership<L extends Leadership>(
  options: LeadershipOptions<L>,
): Promise<L | null> {
  const { now } = options;
  let standbySince: number | null = null;
  let lastReminder = 0;

  while (!options.shouldStop()) {
    let lock: L | null;
    try {
      lock = await options.acquire();
    } catch (error) {
      options.log("warn", "worker.lock.unreachable", { error: errorName(error) });
      await options.sleep(options.unreachableRetryMs);
      continue;
    }

    if (lock) {
      if (options.shouldStop()) {
        // A stop arrived while the lock was being taken: hand it straight back.
        await lock.release().catch(() => undefined);
        return null;
      }
      options.log("info", "worker.lock.acquired", {
        ...(standbySince === null ? {} : { waitedMs: now() - standbySince }),
      });
      return lock;
    }

    const at = now();
    if (standbySince === null) {
      standbySince = at;
      lastReminder = at;
      options.log("info", "worker.standby", { reason: "another worker holds the scheduler lock" });
    } else if (at - lastReminder >= options.standbyReminderMs) {
      lastReminder = at;
      options.log("info", "worker.standby", { waitedMs: at - standbySince });
    }
    await options.sleep(options.standbyPollMs);
  }
  return null;
}

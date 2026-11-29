/**
 * A ceiling on how much credential work runs at once.
 *
 * scrypt is expensive on purpose — about a tenth of a second and 64 MB per
 * derivation at the compiled factor — and asynchronous, which moves the cost
 * off the event loop and onto libuv's thread pool. That pool has four threads
 * and it is shared: DNS lookups for the database host, file reads and zlib all
 * queue behind whatever crypto is running. Before this limiter an unauthenticated
 * flood of sign-ins, each with a fresh random username and so a fresh throttle
 * window, could keep every thread busy deriving keys and ask for gigabytes of
 * memory in a container given 768 MB. Nothing else in the process got a thread.
 *
 * The limiter is a counting semaphore with a bounded waiting line:
 *
 *   — at most `maxConcurrent` tasks run at once;
 *   — up to `maxWaiting` more wait their turn, first come first served;
 *   — anything beyond that is refused at once with `credentialCheckBusy()`
 *     (`auth.busy`, 503), rather than queued behind a backlog it would only
 *     lengthen. An `AppError` like every other refusal, so no caller has to
 *     know a class of this package to answer "busy, try again".
 *
 * Work that only an authenticated person can start — hashing a new password,
 * re-storing one at a raised cost — may wait regardless of the line's length
 * (`waitUnbounded`). It still takes a slot like everything else, so the ceiling
 * on memory and threads holds; it simply is never the thing that gets refused.
 */

import { credentialCheckBusy } from "@mtm/domain/errors";
import { log } from "../observability/log";

/** One line a minute: a flood of refusals must not fill the disk. */
let busyLoggedAt = 0;

function noteCredentialCheckBusy(): void {
  // oxlint-disable-next-line mtm/no-clock-read -- how often the line is emitted, not a business day
  const now = Date.now();
  if (now - busyLoggedAt < 60_000) return;
  busyLoggedAt = now;
  log("warn", "auth.busy", { reason: "limiter" });
}

interface ConcurrencyLimiterOptions {
  /** Tasks allowed to run at the same time. At least one. */
  readonly maxConcurrent: number;
  /** Tasks allowed to wait for a slot before new ones are refused. Zero or more. */
  readonly maxWaiting: number;
}

interface LimiterRunOptions {
  /**
   * Waits for a slot however many are already waiting. For work an
   * unauthenticated caller cannot trigger.
   */
  readonly waitUnbounded?: boolean;
}

interface LimiterLoad {
  readonly active: number;
  readonly waiting: number;
}

export interface ConcurrencyLimiter {
  run<T>(task: () => Promise<T>, options?: LimiterRunOptions): Promise<T>;
  load(): LimiterLoad;
}

export function createConcurrencyLimiter(options: ConcurrencyLimiterOptions): ConcurrencyLimiter {
  const { maxConcurrent, maxWaiting } = options;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new Error(
      `maxConcurrent must be a whole number of at least 1 (received: ${maxConcurrent})`,
    );
  }
  if (!Number.isInteger(maxWaiting) || maxWaiting < 0) {
    throw new Error(`maxWaiting must be a whole number of at least 0 (received: ${maxWaiting})`);
  }

  let active = 0;
  const waiting: (() => void)[] = [];

  function release(): void {
    const next = waiting.shift();
    // The slot passes straight to the next in line, so `active` does not dip
    // and a caller arriving in between cannot jump the queue.
    if (next) next();
    else active -= 1;
  }

  return {
    async run<T>(task: () => Promise<T>, runOptions?: LimiterRunOptions): Promise<T> {
      if (active < maxConcurrent) {
        active += 1;
      } else {
        if (!runOptions?.waitUnbounded && waiting.length >= maxWaiting) {
          noteCredentialCheckBusy();
          throw credentialCheckBusy();
        }
        await new Promise<void>((resolve) => waiting.push(resolve));
      }

      try {
        return await task();
      } finally {
        release();
      }
    },

    load(): LimiterLoad {
      return { active, waiting: waiting.length };
    },
  };
}

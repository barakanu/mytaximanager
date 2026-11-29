/**
 * Telling someone the worker is alive — and when it is not doing its job.
 *
 * A worker that has stopped scheduling looks, from outside, exactly like one
 * with nothing to do: no reminder goes out either way. So it says so, two ways.
 *
 * - A heartbeat file (`WORKER_HEARTBEAT_FILE`), touched on every minute tick
 *   and on every standby poll. The image's HEALTHCHECK reads its age
 *   (`src/healthcheck.ts`), so a wedged event loop or a loop that silently
 *   stopped turns the container unhealthy.
 * - An optional dead-man switch (`WORKER_HEALTHCHECK_URL`, self-hosted
 *   Healthchecks / compatible ping URL): a success ping every few minutes while no job is failing, and
 *   `<url>/fail` as soon as one is. The service alerts when pings stop — a dead
 *   host, a stopped container — which nothing on the host itself can report.
 *
 * Neither ever throws into the scheduler: a heartbeat that cannot be written
 * is a log line.
 */

import { errorName } from "@mtm/domain/errors";
import type { Log } from "@mtm/platform/observability";

export interface LivenessOptions {
  /** Absent: no heartbeat file (a developer's machine). */
  readonly heartbeatFile?: string | undefined;
  /** Absent: no pings. */
  readonly pingUrl?: string | undefined;
  /** Success pings at most this often while nothing changes. */
  readonly pingEveryMs: number;
  readonly now: () => number;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
  readonly ping: (url: string, body: string) => Promise<boolean>;
  readonly log: Log;
}

/** A heartbeat this old means the loop has stopped: three missed minute ticks. */
export const HEARTBEAT_MAX_AGE_MS = 3 * 60_000;

export function heartbeatIsFresh(
  modifiedAtMs: number,
  nowMs: number,
  maxAgeMs = HEARTBEAT_MAX_AGE_MS,
): boolean {
  return nowMs - modifiedAtMs <= maxAgeMs;
}

/** `<url>` for a success, `<url>/fail` for a failure; a trailing slash is not doubled. */
export function pingTarget(url: string, failing: boolean): string {
  // Walk back rather than `/\/+$/`: a healthcheck URL is configuration, and a
  // regex that repeats `/` on attacker-controlled length is what CodeQL flags
  // as js/polynomial-redos.
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) end -= 1;
  const base = url.slice(0, end);
  return failing ? `${base}/fail` : base;
}

export class Liveness {
  private readonly options: LivenessOptions;
  private lastPingAt: number | null = null;
  private lastPingFailing: boolean | null = null;
  private heartbeatBroken = false;

  constructor(options: LivenessOptions) {
    this.options = options;
  }

  /**
   * One sign of life. `failingJobs` names the jobs whose latest slot failed
   * (job names only: they are the schedule's, not anybody's data).
   */
  async beat(failingJobs: readonly string[] = []): Promise<void> {
    await Promise.all([this.touch(), this.maybePing(failingJobs)]);
  }

  private async touch(): Promise<void> {
    const file = this.options.heartbeatFile;
    if (!file) return;
    try {
      await this.options.writeFile(file, new Date(this.options.now()).toISOString());
      this.heartbeatBroken = false;
    } catch (error) {
      // Said once, not every minute; the HEALTHCHECK is what will act on it.
      if (this.heartbeatBroken) return;
      this.heartbeatBroken = true;
      this.options.log("warn", "worker.heartbeat.unwritable", { error: errorName(error) });
    }
  }

  private async maybePing(failingJobs: readonly string[]): Promise<void> {
    const url = this.options.pingUrl;
    if (!url) return;
    const failing = failingJobs.length > 0;
    const now = this.options.now();
    const changed = this.lastPingFailing !== failing;
    const due = this.lastPingAt === null || now - this.lastPingAt >= this.options.pingEveryMs;
    if (!changed && !due) return;

    this.lastPingAt = now;
    this.lastPingFailing = failing;
    const delivered = await this.options
      .ping(pingTarget(url, failing), failing ? `failing: ${failingJobs.join(", ")}` : "ok")
      .catch(() => false);
    if (!delivered) {
      // Try again on the next beat rather than waiting out the interval.
      this.lastPingAt = null;
      this.lastPingFailing = null;
      this.options.log("warn", "worker.healthcheck.ping_failed", { failing });
    }
  }
}

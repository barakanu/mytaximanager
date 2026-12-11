import type { BusinessDay } from "@mtm/domain";

/**
 * What a scheduled job says it did, and the failure that carries it.
 *
 * Its own entry point, `@mtm/services/job-outcome`, because the worker's runner
 * reads a failure's outcome by its class and must not load the database client
 * to do so: the runner is tested with a fake clock and a fake store, and the
 * rest of the services come in only through `main.ts`.
 */

export interface JobOutcome {
  readonly job: string;
  readonly day: BusinessDay;
  /** People reached by this run — not devices, and not those reached before. */
  readonly recipients: number;
  readonly details?: Record<string, number | string>;
}

/**
 * Someone the job should have reached was not.
 *
 * Thrown after everyone else has been tried, so one bad address does not cost
 * the rest their message. `outcome.details.delivery` says whether anyone was
 * reached at all (`partial`) or nobody was (`none`).
 */
export class DeliveryIncompleteError extends Error {
  readonly outcome: JobOutcome;

  constructor(outcome: JobOutcome) {
    super(`${outcome.job} for ${outcome.day} did not reach every recipient`);
    this.name = "DeliveryIncompleteError";
    this.outcome = outcome;
  }
}

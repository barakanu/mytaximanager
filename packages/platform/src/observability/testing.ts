/**
 * Test support for code that is handed its `log` and its `captureException`.
 *
 * The worker's modules take both injected, so a test reads back what a run
 * said instead of spying on the console. One recorder for every suite, so they
 * all assert on the same shape: a line is a level, an event and its fields.
 */

import type { Log } from "./log";

type LogLevel = Parameters<Log>[0];

interface LoggedLine {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>>;
  /** What was thrown, on a line written by `capture`. */
  readonly thrown?: unknown;
}

export interface FakeLog {
  readonly log: Log;
  /**
   * Stands in for `captureException`: one error line named `event`, its
   * context as the fields and `reported: true`, the thrown value kept beside
   * it. Nothing is scrubbed — that is `captureException`'s own contract,
   * tested where it lives.
   */
  readonly capture: (error: unknown, context?: Record<string, unknown>, event?: string) => void;
  /** Every line, in the order it was written. */
  readonly lines: LoggedLine[];
  /** The lines written under one event name. */
  named(event: string): LoggedLine[];
  /** The lines `capture` wrote. */
  reported(): LoggedLine[];
}

export function fakeLog(): FakeLog {
  const lines: LoggedLine[] = [];
  return {
    lines,
    log: (level, event, fields = {}) => {
      lines.push({ level, event, fields });
    },
    capture: (error, context = {}, event = "exception") => {
      lines.push({ level: "error", event, fields: { ...context, reported: true }, thrown: error });
    },
    named: (event) => lines.filter((line) => line.event === event),
    reported: () => lines.filter((line) => line.fields.reported === true),
  };
}

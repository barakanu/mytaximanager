/**
 * The one log line of the repository.
 *
 * Single-line JSON, so a deployment can grep it without a log stack, and the
 * same three fields first every time — when it happened, how bad it is, what
 * it was — then whatever the event is about. The level is written into the
 * line as well as chosen by the stream it goes to: `docker logs` merges stdout
 * and stderr, and a line pasted into a message has left both behind.
 *
 * The fields are written as given, never scrubbed: this is what a process
 * says about itself on its own machine — a job's `attempt`, a queue's `key`,
 * a day. What leaves the machine goes through `captureException`, which scrubs
 * its context and then writes its line through here. An error goes in as its
 * class (`errorName(error)`), never its message, which is where a database
 * key, a signed URL or a figure ends up (`scrub.ts` argues it at length).
 *
 * The worker's modules take it injected as a `Log`, so a test reads back what
 * a run said.
 */

type LogLevel = "info" | "warn" | "error";

export type Log = (level: LogLevel, event: string, fields?: Record<string, unknown>) => void;

/** Writes one line, to the stream its level names. */
export const log: Log = (level, event, fields) => {
  // A line says when it was written: that reading is the record itself, not a
  // rule's input, and the one clock read the packages allow in a body.
  // oxlint-disable-next-line mtm/no-clock-read -- the line's own timestamp
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, ...fields });
  // The one place the repository writes to the console — `no-console` is off
  // for this file alone: the streams are the interface a container runtime and
  // a browser both offer.
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
};

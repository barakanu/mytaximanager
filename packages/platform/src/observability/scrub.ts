/**
 * What an error report may carry out of the process.
 *
 * An exception's message is written by whoever threw it, and in this codebase
 * that includes PostgreSQL ("Key (username)=(…) already exists"), Prisma (the
 * arguments of the failing query), the S3 client (a signed URL) and Node's own
 * errors (an address). None of that belongs in a log line anybody can grep.
 * So a report keeps what identifies the failure — its class, its code, the
 * Next digest, where in the code it was thrown — and drops what describes the
 * data it failed on.
 *
 * Context passed by callers is kept only as short primitives, and every string
 * that is not a known-safe label goes through `scrubText`.
 */

const MAX_FRAMES = 12;
const MAX_CONTEXT_STRING = 200;

/**
 * Context keys whose values are labels this codebase writes, never data.
 *
 * The scheduler's own figures are among them — which attempt, how long a run
 * took, when it is retried or given up, which slot — so a job's reported
 * `<job>.failed` line says what its logged retries say.
 */
const LABEL_KEYS = new Set([
  "day",
  "job",
  "phase",
  "attempt",
  "ms",
  "retryAt",
  "giveUpAt",
  "slot",
  "failedAttempts",
  "surface",
  "method",
  "routePath",
  "routeType",
  "routeKind",
  "routerKind",
  "renderSource",
]);

interface ErrorDescription {
  readonly error: string;
  readonly code?: string;
  readonly digest?: string;
  readonly frames?: readonly string[];
}

function ownString(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null || !(key in value)) return undefined;
  const found = (value as Record<string, unknown>)[key];
  if (typeof found === "string" || typeof found === "number") return String(found);
  return undefined;
}

/** A code is a short identifier (`P2002`, `ECONNREFUSED`, `23505`), never prose. */
function safeCode(value: string | undefined): string | undefined {
  return value && /^[A-Za-z0-9_.-]{1,40}$/.test(value) ? value : undefined;
}

/** Stack frames only: the first lines of `stack` repeat the message. */
function stackFrames(stack: string | undefined): string[] {
  if (!stack) return [];
  return (
    stack
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("at "))
      // Code locations, kept whole: a file and a line number are the point.
      .slice(0, MAX_FRAMES)
  );
}

/**
 * Class, code, digest and frames of a thrown value — never its message.
 *
 * A value that is not an `Error` is named `Unknown`, the word `errorName` in
 * `@mtm/domain/errors` answers for it: a job that throws a string is logged
 * under one name whichever line reports it. This package imports nothing of
 * the repository's own (`scripts/lint-rules/layers.mjs`), so the word is
 * written here rather than imported, and `scrub.test.ts` pins it.
 */
export function describeError(error: unknown): ErrorDescription {
  const name = error instanceof Error ? error.name : "Unknown";
  const code = safeCode(ownString(error, "code"));
  const digest = safeCode(ownString(error, "digest"));
  const frames = error instanceof Error ? stackFrames(error.stack) : [];
  return {
    error: name,
    ...(code ? { code } : {}),
    ...(digest ? { digest } : {}),
    ...(frames.length > 0 ? { frames } : {}),
  };
}

/**
 * Removes the shapes personal data and secrets take in free text.
 *
 * Deliberately blunt: a figure in a label is lost along with every amount, and
 * that is the right way round for a ledger.
 */
export function scrubText(text: string): string {
  return (
    text
      // Credentials in a connection string or URL, then the rest of any URL.
      // Scheme length is bounded so a long run of letters cannot thrash the
      // engine looking for `://` that never arrives (js/polynomial-redos).
      .replace(/[a-z][a-z0-9+.-]{0,64}:\/\/[^\s"'<>)]+/gi, "[url]")
      // Local and domain lengths are bounded, and domain labels exclude `.`, so
      // a long run of letters with no `@` cannot thrash the engine.
      .replace(/[^\s@"'<>()]{1,64}@[^\s@"'<>().]{1,253}(?:\.[a-z]{2,63})+/gi, "[email]")
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
      // Bearer tokens, signatures, hashes, keys.
      .replace(/\b[A-Za-z0-9+/_=-]{24,}\b/g, "[token]")
      // What PostgreSQL and Prisma quote: values, not identifiers worth keeping.
      .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
      .replace(/=\([^)]*\)/g, "=(…)")
      // Amounts, phone numbers, dates, counts.
      .replace(/\d[\d\s.,:/-]*\d|\d/g, "#")
  );
}

type Primitive = string | number | boolean | null;

/**
 * Short primitives only; strings that are not labels are scrubbed.
 *
 * A `digest` is kept when it is shaped like one — the short identifier Next
 * gives a server error — and scrubbed like any text when it is not: the
 * browser reports the digest it received, and what it sends is whatever it
 * holds, so a sentence in that field is a sentence, not a label.
 */
export function scrubContext(
  context: Readonly<Record<string, unknown>>,
): Record<string, Primitive> {
  const kept: Record<string, Primitive> = {};
  for (const [key, value] of Object.entries(context)) {
    if (value === null || typeof value === "boolean") {
      kept[key] = value;
    } else if (key === "digest" && (typeof value === "string" || typeof value === "number")) {
      kept[key] = safeCode(String(value)) ?? scrubText(String(value)).slice(0, MAX_CONTEXT_STRING);
    } else if (typeof value === "number") {
      kept[key] = LABEL_KEYS.has(key) ? value : "#";
    } else if (typeof value === "string") {
      const text = LABEL_KEYS.has(key) ? value : scrubText(value);
      kept[key] = text.slice(0, MAX_CONTEXT_STRING);
    }
    // Objects and arrays are dropped: they are how rows and payloads travel.
  }
  return kept;
}

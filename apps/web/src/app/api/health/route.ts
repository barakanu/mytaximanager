import { NextResponse } from "next/server";
import { readiness } from "@mtm/services";

/**
 * Readiness: the database answers.
 *
 * Docker HEALTHCHECK hits this URL and only needs the status code. The body
 * stays minimal on purpose — advertising which dependencies are up is a
 * reconnaissance gift on an unauthenticated endpoint.
 *
 * One exception: object deletions the store has refused for about a day. It
 * does not fail the check (a restart would not help), but a document someone
 * asked to erase is still in the bucket, and a monitor polling this URL is the
 * one reader sure to notice. The field carries `"unknown"` when the count could
 * not be read at all, because "nobody could say" and "nothing is stuck" are not
 * the same answer and used to leave through this endpoint as the same body.
 *
 * Never cached. A proxy that held a 200 for a minute would keep sending
 * traffic to an instance that had already lost the database, which is the one
 * thing this endpoint exists to prevent.
 */
const NEVER_CACHED = { "Cache-Control": "no-store, max-age=0" } as const;

export async function GET(): Promise<NextResponse> {
  const checks = await readiness();
  const stuck = checks.stuckObjectDeletions;
  return NextResponse.json(
    {
      ok: checks.ok,
      ...(stuck === null
        ? { stuckObjectDeletions: "unknown" }
        : stuck > 0
          ? { stuckObjectDeletions: stuck }
          : {}),
    },
    { status: checks.ok ? 200 : 503, headers: NEVER_CACHED },
  );
}

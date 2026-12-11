import { NextResponse } from "next/server";

/**
 * Liveness: the Node process is up.
 *
 * Distinct from `/api/health` (readiness / database). Orchestrators that need
 * a cheap "restart me if this fails" probe should hit this URL so a brief
 * Postgres blip does not thrash the container.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}

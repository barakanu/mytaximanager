import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { readSignedInSession, type SignedInUser } from "@/lib/session";

type StepUpOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly messageKey: string; readonly params?: Record<string, unknown> };

/** Session ready for a step-up, or a 401 response. */
export async function sessionForStepUp(): Promise<SignedInUser | NextResponse> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword || session.mustEnrollMfa) {
    return apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");
  }
  return session;
}

/** JSON for a step-up service outcome. */
export function stepUpJson(outcome: StepUpOutcome): NextResponse {
  if (!outcome.ok) {
    return NextResponse.json(
      {
        errorKey: outcome.messageKey,
        ...(outcome.params ? { params: outcome.params } : {}),
      },
      { status: 401 },
    );
  }
  return NextResponse.json({ ok: true });
}

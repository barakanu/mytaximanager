import { NextResponse } from "next/server";
import { beginWebAuthnStepUp } from "@mtm/services";
import { errorResponse } from "@/lib/api-response";
import { sessionForStepUp } from "@/lib/step-up-route";

/** Options for a passkey step-up on an already open session. */
export async function POST(): Promise<NextResponse> {
  const session = await sessionForStepUp();
  if (session instanceof NextResponse) return session;

  try {
    const { challengeId, options } = await beginWebAuthnStepUp(session);
    return NextResponse.json({ challengeId, options });
  } catch (error) {
    return errorResponse(error, "auth.mfa.challengeInvalid");
  }
}

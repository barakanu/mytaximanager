import { NextResponse } from "next/server";
import { beginWebAuthnRegistration } from "@mtm/services";
import { apiError, errorResponse } from "@/lib/api-response";
import { readSignedInSession } from "@/lib/session";

/**
 * Options for creating a passkey. Allowed for a session that still owes
 * enrollment, or a fully signed-in account adding another key.
 */
export async function POST(): Promise<NextResponse> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword) {
    return apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");
  }

  try {
    const { challengeId, options } = await beginWebAuthnRegistration(session);
    return NextResponse.json({ challengeId, options });
  } catch (error) {
    return errorResponse(error, "auth.mfa.registrationFailed");
  }
}

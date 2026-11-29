import { NextResponse } from "next/server";
import { beginWebAuthnAuthentication } from "@mtm/services";
import { errorResponse } from "@/lib/api-response";
import { readMfaPendingToken } from "@/lib/mfa-pending";

export async function POST(): Promise<NextResponse> {
  const token = await readMfaPendingToken();
  if (!token) {
    return NextResponse.json({ errorKey: "auth.mfa.pendingExpired" }, { status: 401 });
  }
  try {
    const { challengeId, options } = await beginWebAuthnAuthentication(token);
    return NextResponse.json({ challengeId, options });
  } catch (error) {
    return errorResponse(error, "auth.mfa.challengeInvalid");
  }
}

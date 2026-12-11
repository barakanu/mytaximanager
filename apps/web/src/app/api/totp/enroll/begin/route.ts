import { NextResponse } from "next/server";
import { beginTotpEnrollment } from "@mtm/services";
import { apiError, errorResponse } from "@/lib/api-response";
import { readSignedInSession } from "@/lib/session";
import { totpQrSvg } from "@/features/auth/totp-qr";

/**
 * Begin TOTP enrollment. Allowed for a session that still owes a second
 * factor, or a fully signed-in account adding one.
 */
export async function POST(): Promise<NextResponse> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword) {
    return apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");
  }

  try {
    const begun = await beginTotpEnrollment(session, new Date());
    return NextResponse.json({
      ok: true,
      secretBase32: begun.secretBase32,
      qrSvg: totpQrSvg(begun.otpauthUri),
      otpauthUri: begun.otpauthUri,
    });
  } catch (error) {
    return errorResponse(error, "auth.totp.beginFailed");
  }
}

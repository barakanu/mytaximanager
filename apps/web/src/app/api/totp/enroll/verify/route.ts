import { NextResponse } from "next/server";
import { finishTotpEnrollment } from "@mtm/services";
import { totpCodeSchema } from "@mtm/domain/validation";
import { apiError, errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { readSignedInSession } from "@/lib/session";

/**
 * Confirm TOTP enrollment with a six-digit code. Same session rules as begin.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword) {
    return apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");
  }

  const json = await readJson(request);
  if (json instanceof NextResponse) return json;
  const parsed = totpCodeSchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    await finishTotpEnrollment(session, parsed.data.code, new Date());
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "auth.totp.confirmFailed");
  }
}

import { NextResponse } from "next/server";
import { finishTotpStepUp } from "@mtm/services";
import { totpCodeSchema } from "@mtm/domain/validation";
import { errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { sessionForStepUp, stepUpJson } from "@/lib/step-up-route";

/** Verifies a TOTP code and stamps the session's re-authentication window. */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await sessionForStepUp();
  if (session instanceof NextResponse) return session;

  const json = await readJson(request);
  if (json instanceof NextResponse) return json;
  const parsed = totpCodeSchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    return stepUpJson(await finishTotpStepUp(session, session.sessionId, parsed.data.code));
  } catch (error) {
    return errorResponse(error, "auth.mfa.challengeInvalid");
  }
}

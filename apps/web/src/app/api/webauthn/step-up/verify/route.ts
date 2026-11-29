import { NextResponse } from "next/server";
import { z } from "zod";
import { finishWebAuthnStepUp } from "@mtm/services";
import { errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { sessionForStepUp, stepUpJson } from "@/lib/step-up-route";

const bodySchema = z.object({
  challengeId: z.string().min(1).max(200),
  response: z.record(z.string(), z.unknown()),
});

/** Verifies a passkey and stamps the session's re-authentication window. */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await sessionForStepUp();
  if (session instanceof NextResponse) return session;

  const json = await readJson(request);
  if (json instanceof NextResponse) return json;
  const parsed = bodySchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    return stepUpJson(
      await finishWebAuthnStepUp(
        session,
        session.sessionId,
        parsed.data.challengeId,
        parsed.data.response as unknown as Parameters<typeof finishWebAuthnStepUp>[3],
      ),
    );
  } catch (error) {
    return errorResponse(error, "auth.mfa.challengeInvalid");
  }
}

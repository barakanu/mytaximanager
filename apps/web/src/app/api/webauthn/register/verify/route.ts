import { NextResponse } from "next/server";
import { z } from "zod";
import { finishWebAuthnRegistration } from "@mtm/services";
import { apiError, errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { readSignedInSession } from "@/lib/session";

const bodySchema = z.object({
  challengeId: z.string().min(1).max(200),
  response: z.record(z.string(), z.unknown()),
});

export async function POST(request: Request): Promise<NextResponse> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword) {
    return apiError(401, "NON_AUTHENTICATED", "errors.NON_AUTHENTICATED");
  }

  const json = await readJson(request);
  if (json instanceof NextResponse) return json;
  const parsed = bodySchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    await finishWebAuthnRegistration(
      session,
      parsed.data.challengeId,
      parsed.data.response as unknown as Parameters<typeof finishWebAuthnRegistration>[2],
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "auth.mfa.registrationFailed");
  }
}

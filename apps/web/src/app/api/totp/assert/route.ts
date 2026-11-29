import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { finishTotpAuthentication, touchTrustedDeviceMfa } from "@mtm/services";
import { totpCodeSchema } from "@mtm/domain/validation";
import { errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { clientAddressOf } from "@/lib/client-address";
import { readDeviceToken } from "@/lib/device";
import { clearMfaPendingToken, readMfaPendingToken } from "@/lib/mfa-pending";
import { openSession } from "@/lib/session";

export async function POST(request: Request): Promise<NextResponse> {
  const token = await readMfaPendingToken();
  if (!token) {
    return NextResponse.json({ errorKey: "auth.mfa.pendingExpired" }, { status: 401 });
  }
  const json = await readJson(request);
  if (json instanceof NextResponse) return json;
  const parsed = totpCodeSchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    const requestHeaders = await headers();
    const outcome = await finishTotpAuthentication(
      token,
      parsed.data.code,
      clientAddressOf(requestHeaders),
      new Date(),
    );
    if (!outcome.ok) {
      return NextResponse.json(
        {
          errorKey: outcome.messageKey,
          ...(outcome.params ? { params: outcome.params } : {}),
        },
        { status: 401 },
      );
    }
    await openSession(outcome.userId, {
      userAgent: requestHeaders.get("user-agent"),
      expectedPasswordHash: outcome.passwordHash,
      connection: {
        kind: "SIGN_IN",
        ipAddress: clientAddressOf(requestHeaders),
      },
    });
    await touchTrustedDeviceMfa(await readDeviceToken());
    await clearMfaPendingToken();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "auth.mfa.challengeInvalid");
  }
}

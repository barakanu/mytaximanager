import { NextResponse } from "next/server";
import { z } from "zod";
import { publicVapidKey, removePushSubscription, savePushSubscription } from "@mtm/services";
import { authenticate, errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { isKnownPushEndpoint } from "@/lib/push-endpoint";

/**
 * `/api/push`: the push subscriptions of the signed-in account.
 *
 * A write from a page on another site never reaches here — `proxy.ts` refuses
 * every cross-origin non-GET `/api/*` request — and `readJson` refuses a body a
 * plain form could have sent. What is left to this handler is which endpoints
 * are acceptable: a push service's, over https, and nothing else, so a
 * subscription cannot make the server call an arbitrary address.
 *
 * Session first, then input, as every handler here does (`@/lib/api-response`).
 * Whether a body is well formed is not a question worth answering for a caller
 * that has not yet said who it is.
 */

const subscriptionSchema = z.object({
  endpoint: z.url().max(2048).refine(isKnownPushEndpoint),
  keys: z.object({ p256dh: z.string().min(1).max(512), auth: z.string().min(1).max(512) }),
});

const removalSchema = z.object({ endpoint: z.url().max(2048) });

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ publicKey: publicVapidKey() });
}

export async function POST(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  const json = await readJson(request);
  if (json instanceof NextResponse) return json;

  const parsed = subscriptionSchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    await savePushSubscription(user, {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "push.subscribe.failed");
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  const json = await readJson(request);
  if (json instanceof NextResponse) return json;

  const parsed = removalSchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();

  try {
    await removePushSubscription(user, parsed.data.endpoint);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "push.unsubscribe.failed");
  }
}

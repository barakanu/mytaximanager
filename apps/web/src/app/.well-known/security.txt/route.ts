import { NextResponse } from "next/server";
import { securityTxt } from "@/lib/security-txt";

/** Read when asked: `Expires` is counted from the day of the request. */
export const dynamic = "force-dynamic";

/**
 * RFC 9116 security.txt (`@/lib/security-txt`): the deployment's contact and
 * address, the software's policy, and an expiry just under a year ahead.
 *
 * Contact stays an env override until a human sets the real reporting address
 * (`docs/security/human-actions.md`); a deployment refuses to start without one.
 */
export function GET(): NextResponse {
  const body = securityTxt({
    appUrl: process.env.APP_URL,
    contact: process.env.MTM_SECURITY_CONTACT,
    now: new Date(),
  });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

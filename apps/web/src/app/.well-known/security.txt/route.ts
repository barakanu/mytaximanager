import { NextResponse } from "next/server";

/**
 * RFC 9116 security.txt, filled from the deployment's public origin.
 *
 * Contact stays an env override until a human sets the real reporting address
 * (`docs/security/a-faire-par-un-humain.md`). Canonical and Policy follow
 * `APP_URL` so they never point at example.com in production.
 */
export function GET(): NextResponse {
  const origin = (() => {
    try {
      return new URL(process.env.APP_URL ?? "https://www.example.com").origin;
    } catch {
      return "https://www.example.com";
    }
  })();
  const contact = process.env.MTM_SECURITY_CONTACT?.trim() || "mailto:security-reports@example.com";
  const body = [
    "# https://www.rfc-editor.org/rfc/rfc9116",
    `Contact: ${contact}`,
    "Preferred-Languages: en, fr",
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${origin}/SECURITY.md`,
    "Expires: 2027-10-17T00:00:00.000Z",
    "",
  ].join("\n");

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

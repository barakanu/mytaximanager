import { NextResponse } from "next/server";
import { removeAttachment, viewUrl } from "@mtm/services";
import { authenticate, errorResponse, invalidInput } from "@/lib/api-response";
import { isUuid } from "@/lib/uuid";

/**
 * Reading and withdrawing one attachment.
 *
 * A viewing link is minted per request and expires within minutes: the bucket
 * is private, and a link that outlives the page it was made for would be a
 * quiet way around that. Listing and viewing share the same ACL as attach /
 * remove — a partner never sees another person's licence photograph.
 *
 * The id is checked before it reaches the database: a UUID column handed
 * `not-a-uuid` fails as an unexplained 500, where the truth is a bad request.
 */

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  if (!isUuid(id)) return invalidInput();

  try {
    return NextResponse.json({ url: await viewUrl(id, user) });
  } catch (error) {
    return errorResponse(error, "attachments.view.failed");
  }
}

export async function DELETE(_request: Request, { params }: Context): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  if (!isUuid(id)) return invalidInput();

  try {
    await removeAttachment(id, user);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "attachments.remove.failed");
  }
}

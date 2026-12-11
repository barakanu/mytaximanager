import { NextResponse } from "next/server";
import { viewUrl } from "@mtm/services";
import { authenticate, errorResponse, invalidInput } from "@/lib/api-response";
import { isUuid } from "@/lib/uuid";

/**
 * Opening one attachment, as a link.
 *
 * The sibling GET answers the signed address as JSON, for a script. This one
 * follows it: a redirect to the object, so an anchor with `target="_blank"`
 * shows the photograph in a new tab in one tap — the only way iOS lets a page
 * open a tab at all. A button that fetched the address and then called
 * `window.open` was refused there, silently, because after the `await` the
 * tap was over.
 *
 * Same session check and the same ACL as the sibling (`viewUrl` decides who
 * may see what), and the same refusals, with one difference: a request with
 * no session is a person in a new tab, not a script reading JSON, so it is
 * sent to the sign-in screen. Nothing is cached, because the address the
 * redirect names expires within minutes.
 */

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) {
    return NextResponse.redirect(new URL("/sign-in", request.url), 303);
  }

  const { id } = await params;
  if (!isUuid(id)) return invalidInput();

  try {
    const response = NextResponse.redirect(await viewUrl(id, user), 302);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return errorResponse(error, "attachments.open.failed");
  }
}

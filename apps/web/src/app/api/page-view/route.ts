import { NextResponse } from "next/server";
import { z } from "zod";
import { trackEvent } from "@mtm/platform/observability";
import { recordPageView } from "@mtm/services";
import { authenticate, errorResponse, invalidInput, readJson } from "@/lib/api-response";
import { viewQuery } from "@/lib/search-params";
import { isUuid } from "@/lib/uuid";

/**
 * `/api/page-view`: a screen the signed-in person arrived on.
 *
 * Sent from the browser by `PageViews`, in the application's layout, once per
 * arrival. Four pages used to count themselves as they rendered on the
 * server, and a `<Link>` prefetch renders the page it points at: a dashboard
 * link scrolled into view counted as a visit to the dashboard.
 *
 * Two records leave. The product event names the screen and never a record
 * (`@mtm/platform/observability`), once per arrival: other dates on the same screen
 * (`sameScreen`) are not a visit. The trail names the fiche, the day and the
 * person, at every change: that is what it is for. A search term is dropped
 * before either is written.
 * Session first, then input, as every handler here does; a page on another
 * site is refused before this, in `proxy.ts`.
 */

const bodySchema = z.object({
  path: z.string().max(200),
  // Dropped rather than refused: a screen opened with an odd query was still
  // opened, and refusing the body would lose the view and the count with it.
  query: z.string().max(200).optional().catch(undefined),
  // Only the query changed. Anything but `true` is an arrival.
  sameScreen: z.boolean().optional().catch(undefined),
});

/** The screen a path shows, ids written `[id]`; null for anything that is not a path of this application. */
function screenOf(path: string): string | null {
  if (!path.startsWith("/")) return null;
  const segments = (path === "/" ? [] : path.slice(1).split("/")).map((segment) =>
    isUuid(segment) ? "[id]" : segment,
  );
  const named = segments.every((segment) => segment === "[id]" || /^[a-z][a-z-]*$/.test(segment));
  return named ? `/${segments.join("/")}` : null;
}

export async function POST(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  const json = await readJson(request);
  if (json instanceof NextResponse) return json;

  const parsed = bodySchema.safeParse(json.body);
  if (!parsed.success) return invalidInput();
  const screen = screenOf(parsed.data.path);
  if (screen === null) return invalidInput();

  if (parsed.data.sameScreen !== true) trackEvent("page.view", { path: screen });
  const query = viewQuery(new URLSearchParams(parsed.data.query ?? ""));
  try {
    await recordPageView(user, query ? `${parsed.data.path}?${query}` : parsed.data.path);
  } catch (error) {
    // Answered and logged as every handler's failure is: by name, never a
    // message that might carry the path or the SQL.
    return errorResponse(error, "page-view.failed");
  }
  return new NextResponse(null, { status: 204 });
}

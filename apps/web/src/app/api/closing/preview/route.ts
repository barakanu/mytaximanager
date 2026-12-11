import { NextResponse } from "next/server";
import { type BusinessDay, isFleetManager, toBusinessDay } from "@mtm/domain";
import { closingPreview } from "@mtm/services";
import { authenticate, errorResponse, forbidden, invalidInput } from "@/lib/api-response";

/**
 * What closing the books through a day would close, before it is closed.
 *
 * Read by the closing form as the manager picks a date: the working days still
 * missing takings in the period, and the balances the closing would freeze. A
 * read, so a GET — nothing here changes the books.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  if (!isFleetManager(user.role)) return forbidden();

  const raw = new URL(request.url).searchParams.get("through");
  let through: BusinessDay;
  try {
    through = toBusinessDay(raw ?? "");
  } catch {
    return invalidInput("validation.dateFormat");
  }

  try {
    return NextResponse.json(await closingPreview(through, user), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, "closing.preview.failed");
  }
}

import { NextResponse } from "next/server";
import { isFleetManager } from "@mtm/domain";
import { exportPersonalData, recordExport } from "@mtm/services";
import { authenticate, errorResponse, forbidden, invalidInput } from "@/lib/api-response";
import { isUuid } from "@/lib/uuid";

/**
 * Personal-data portability for one subject (Art. 15 / 20).
 *
 * Distinct from the fleet CSV exports: those are the books; this is the
 * person's identifiers, sessions and attributions. Managers may export any
 * account or driver; a partner may export only their own package (`kind=user`
 * with their id, or `id=self`).
 */
export async function GET(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const rawId = url.searchParams.get("id");
  if (kind !== "user" && kind !== "driver") return invalidInput();

  const id = rawId === "self" && kind === "user" ? user.id : rawId;
  // Checked before the database sees it: a UUID column handed anything else
  // fails as an unexplained 500.
  if (!isUuid(id)) return invalidInput();

  const isSelf = kind === "user" && id === user.id;
  if (!isFleetManager(user.role) && !isSelf) return forbidden();

  try {
    const { fileName, content } = await exportPersonalData(kind, id, user);
    await recordExport(user, {
      entityType: kind === "user" ? "User" : "Driver",
      entityId: id,
      kind,
    });
    return new NextResponse(content, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error, "privacy.export.failed");
  }
}

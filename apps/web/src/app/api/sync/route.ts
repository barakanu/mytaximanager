import { NextResponse } from "next/server";
import { isFleetManager } from "@mtm/domain";
import type { SyncResponseBody } from "@mtm/domain/sync";
import { syncBatchSchema } from "@mtm/domain/validation";
import { applySyncBatch } from "@mtm/services";
import {
  authenticate,
  forbidden,
  invalidInput,
  readJson,
  refuseOtherAccount,
} from "@/lib/api-response";

/**
 * The single entry point for everything recorded in the field.
 *
 * Who may send, and whether the request is a batch at all, is this handler's;
 * what each operation comes to is the services' (`applySyncBatch`), which
 * answer operation by operation so that one bad entry in a reconnection batch
 * does not hold up the twenty good ones behind it.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  // Before the role: a tab still sending for an account that has signed out is
  // told so, rather than that the account now signed in may not record.
  const otherAccount = refuseOtherAccount(request, user.id);
  if (otherAccount) return otherAccount;
  if (!isFleetManager(user.role)) return forbidden();

  const read = await readJson(request);
  if (read instanceof NextResponse) return read;
  const batch = syncBatchSchema.safeParse(read.body);
  if (!batch.success) return invalidInput();

  // The batch itself succeeded even when individual entries were refused: the
  // detail lives in `results`, and a blanket error status would make the device
  // retry operations the server has already judged.
  const body: SyncResponseBody = {
    results: await applySyncBatch(batch.data.operations, user),
  };
  return NextResponse.json(body);
}

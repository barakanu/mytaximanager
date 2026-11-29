import { discardAttachment, retryAttachment } from "./attachments";
import { requestDrain } from "@mtm/domain/offline/drain-request";
import { discard, retry } from "./queue";

/**
 * The two ways out of a refusal, for either queue.
 *
 * A refused item is shown in three places — the sync badge, "on this device"
 * under a list, the record's own documents — and each offers the same two
 * controls. What they do is written here once, so no screen forgets that a
 * retry has to be followed by a drain, or clears a photograph's refusal with
 * the entry queue's function.
 */

export interface RefusedRef {
  readonly id: string;
  readonly source: "entry" | "attachment";
}

/** Clears the refusal and asks for the item to be sent again straight away. */
export async function retryRefusal(item: RefusedRef): Promise<void> {
  await (item.source === "attachment" ? retryAttachment(item.id) : retry(item.id));
  requestDrain();
}

/** Removes the item the manager has chosen to abandon. */
export async function discardRefusal(item: RefusedRef): Promise<void> {
  await (item.source === "attachment" ? discardAttachment(item.id) : discard(item.id));
}

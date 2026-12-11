import { QUEUE_OWNER_HEADER } from "@mtm/domain/sync";

// Timers exist in every runtime that drains the queue; declaring them here
// keeps the domain free of a DOM or Node `types` entry.
declare function setTimeout(handler: () => void, timeout: number): unknown;
declare function clearTimeout(handle: unknown): void;

/**
 * Who the queue is working for on this device, right now.
 *
 * A phone handed to someone else must not send one person's entries under
 * another's name: the server records whoever holds the session as the author.
 * Each queued item is therefore tagged with the account that queued it, and
 * waits for that account to sign back in.
 *
 * Set by the signed-in layout before its first drain. A module value rather
 * than a context, because the queue is called from event handlers and from the
 * drain loop, not only from render — and it names exactly one thing: the
 * account whose session this tab holds.
 */

let owner: string | null = null;
const ownerListeners = new Set<() => void>();

export function setQueueOwner(id: string | null): void {
  if (owner === id) return;
  owner = id;
  for (const listener of ownerListeners) listener();
}

/**
 * Tells a component when the account named here changes.
 *
 * A component showing what this account has waiting may render before the
 * layout has named it; without this it would show nothing until something else
 * made it render again.
 */
export function onQueueOwnerChange(listener: () => void): () => void {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
}

export function queueOwner(): string | null {
  return owner;
}

/**
 * The account named here, waiting up to `waitMs` for the signed-in layout to
 * name it.
 *
 * A page loaded whole streams its form and the layout around it apart, and a
 * form that is live can be sent before the layout's effect has named anyone —
 * a count typed straight after opening its page was refused as signed out.
 * Null only when nobody is named by then.
 */
export function namedQueueOwner(waitMs: number): Promise<string | null> {
  if (owner !== null) return Promise.resolve(owner);
  return new Promise((resolve) => {
    // Nobody is named while this waits, so the first change names someone.
    const stop = onQueueOwnerChange(() => {
      clearTimeout(timer);
      stop();
      resolve(owner);
    });
    const timer = setTimeout(() => {
      stop();
      resolve(owner);
    }, waitMs);
  });
}

/**
 * Names the account a request is sent for, so the server can refuse another's
 * session. The item's own owner, never the tab's: between queueing and sending,
 * the tab may have become someone else's.
 */
export function ownerHeaders(ownerId: string | undefined): Record<string, string> {
  return ownerId ? { [QUEUE_OWNER_HEADER]: ownerId } : {};
}

/**
 * Whether a queued item belongs to the account now signed in.
 *
 * Only an item tagged with that account. One with no tag was queued before
 * ownership was recorded, and nothing on the device says who typed it: sending
 * it under whichever session happens to be open would write one person's
 * takings under another's name. It is never sent; see `isOwnerless`.
 */
export function ownedBy(item: { ownerId?: string | undefined }, ownerId: string | null): boolean {
  return ownerId !== null && item.ownerId === ownerId;
}

/**
 * An item nobody can be shown to have queued.
 *
 * Kept, and shown to the account on the device so it can be looked at and let
 * go — silently dropping it would lose a figure, silently sending it would
 * misattribute one.
 */
export function isOwnerless(item: { ownerId?: string | undefined }): boolean {
  return item.ownerId === undefined;
}

import { afterEach, describe, expect, it } from "vitest";
import {
  isOwnerless,
  namedQueueOwner,
  onQueueOwnerChange,
  ownedBy,
  ownerHeaders,
  queueOwner,
  setQueueOwner,
} from "./owner";
import { QUEUE_OWNER_HEADER } from "@mtm/domain/sync";

/**
 * Whose entries a device sends.
 *
 * The server writes whoever holds the session as the author of what arrives. A
 * queue that sent everything on the phone would put one manager's takings under
 * another's name the first time the phone changed hands.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

afterEach(() => setQueueOwner(null));

describe("ownedBy", () => {
  it("keeps another account's items back", () => {
    expect(ownedBy({ ownerId: ADA }, ADA)).toBe(true);
    expect(ownedBy({ ownerId: ADA }, GRACE)).toBe(false);
    expect(ownedBy({ ownerId: ADA }, null)).toBe(false);
  });

  it("never lets an item queued before owners were recorded go up under whoever is signed in", () => {
    expect(ownedBy({}, ADA)).toBe(false);
    expect(ownedBy({}, null)).toBe(false);
    expect(isOwnerless({})).toBe(true);
    expect(isOwnerless({ ownerId: ADA })).toBe(false);
  });
});

describe("the owner a tab works for", () => {
  it("names the account it works for, and names it to the server", () => {
    setQueueOwner(ADA);
    expect(queueOwner()).toBe(ADA);
    expect(ownerHeaders(ADA)).toEqual({ [QUEUE_OWNER_HEADER]: ADA });
  });

  it("claims nothing before an account has said who it is", () => {
    expect(queueOwner()).toBeNull();
    expect(ownerHeaders(undefined)).toEqual({});
  });

  it("names the account an item was queued by, not the one holding the tab", () => {
    setQueueOwner(GRACE);
    expect(ownerHeaders(ADA)).toEqual({ [QUEUE_OWNER_HEADER]: ADA });
  });

  it("tells whoever listens when the account changes, and only then", () => {
    const heard: (string | null)[] = [];
    const stop = onQueueOwnerChange(() => heard.push(queueOwner()));

    setQueueOwner(ADA);
    setQueueOwner(ADA);
    setQueueOwner(GRACE);
    stop();
    setQueueOwner(null);

    expect(heard).toEqual([ADA, GRACE]);
  });
});

describe("namedQueueOwner", () => {
  it("answers at once when an account is already named", async () => {
    setQueueOwner(ADA);
    await expect(namedQueueOwner(0)).resolves.toBe(ADA);
  });

  it("waits for the layout to name the account", async () => {
    const named = namedQueueOwner(1_000);
    setQueueOwner(GRACE);
    await expect(named).resolves.toBe(GRACE);
  });

  it("answers null when nobody is named in time", async () => {
    await expect(namedQueueOwner(5)).resolves.toBeNull();
  });
});

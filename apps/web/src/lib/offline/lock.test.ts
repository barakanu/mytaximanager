import { describe, expect, it, vi } from "vitest";
import { withQueueLock } from "./lock";

/**
 * One drain at a time, per queue.
 *
 * `online`, `visibilitychange` and a page mounting all start a drain, often in
 * the same instant. Two at once send the same photograph twice — and a
 * photograph going up slowly must not keep the day's takings waiting.
 */

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** A stand-in LockManager with the one property that matters: one holder per name. */
function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const request = vi.fn((name: string, callback: () => Promise<unknown>) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(callback, callback);
    tails.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  });
  return { request };
}

describe.each([
  ["without the Web Locks API", () => ({})],
  ["with the Web Locks API", () => ({ locks: fakeLocks() })],
])("withQueueLock %s", (_label, navigatorStub) => {
  it("runs a second drain of the same queue only once the first has finished", async () => {
    vi.stubGlobal("navigator", navigatorStub());
    const order: string[] = [];
    const first = gate();

    const one = withQueueLock("entries", async () => {
      order.push("first:start");
      await first.opened;
      order.push("first:end");
      return 1;
    });
    const two = withQueueLock("entries", async () => {
      order.push("second");
      return 2;
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["first:start"]);

    first.open();
    expect(await Promise.all([one, two])).toEqual([1, 2]);
    expect(order).toEqual(["first:start", "first:end", "second"]);
  });

  it("does not make entries wait behind a photograph", async () => {
    vi.stubGlobal("navigator", navigatorStub());
    const upload = gate();

    const photos = withQueueLock("photos", () => upload.opened.then(() => "uploaded"));
    await expect(withQueueLock("entries", async () => "sent")).resolves.toBe("sent");

    upload.open();
    await expect(photos).resolves.toBe("uploaded");
  });

  it("does not let a failed drain hold up the next one", async () => {
    vi.stubGlobal("navigator", navigatorStub());
    const failing = withQueueLock("photos", () => Promise.reject(new Error("quota")));
    const next = withQueueLock("photos", async () => "ran");

    await expect(failing).rejects.toThrow("quota");
    await expect(next).resolves.toBe("ran");
  });
});

it("asks the Web Locks API for a lock per queue, shared with every other tab", async () => {
  const locks = fakeLocks();
  vi.stubGlobal("navigator", { locks });

  await withQueueLock("entries", async () => undefined);
  await withQueueLock("photos", async () => undefined);

  expect(locks.request.mock.calls.map(([name]) => name)).toEqual([
    "mtm-offline-entries",
    "mtm-offline-photos",
  ]);
});

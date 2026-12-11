import { describe, expect, it } from "vitest";
import { savedNoticeKey } from "./queued-notice";

/**
 * What a form says once the entry is on the device and not yet on the server:
 * "it will send when the network returns" only while that is true.
 */
describe("savedNoticeKey", () => {
  it("says the entry is being sent while there is a network that leads here", () => {
    expect(savedNoticeKey({ connection: "online", reachable: true })).toBe("sync.savedSending");
  });

  it("says it will send when the network returns, with no network or none that leads here", () => {
    expect(savedNoticeKey({ connection: "offline", reachable: true })).toBe("sync.savedOffline");
    expect(savedNoticeKey({ connection: "online", reachable: false })).toBe("sync.savedOffline");
    expect(savedNoticeKey({ connection: "offline", reachable: false })).toBe("sync.savedOffline");
  });
});

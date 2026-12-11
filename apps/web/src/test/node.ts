import { beforeEach, vi } from "vitest";

/**
 * Loaded before every web test that runs in node.
 *
 * Node has a `navigator` of its own, and it is not a browser's: no Web Locks,
 * no connection flag. The offline modules read both, so every test starts
 * from an empty one — the queue's per-tab lock, a connection nobody has
 * reported on — and stubs what it means to change.
 */
beforeEach(() => {
  vi.stubGlobal("navigator", {});
});

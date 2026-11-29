import "fake-indexeddb/auto";
import { afterEach, vi } from "vitest";

/**
 * Loaded before every web test file, in node and in the browser-like project.
 *
 * An IndexedDB for the device's queue (`fake-indexeddb`, which each queue test
 * used to import itself), and no global a test stubbed carried into the next.
 */
afterEach(() => {
  vi.unstubAllGlobals();
});

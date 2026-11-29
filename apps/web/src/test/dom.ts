import { afterEach } from "vitest";
import { unmountAll } from "./render";

/**
 * Loaded before every web test that runs in the browser-like project (jsdom):
 * React told it is under test, so it flushes effects inside `act`, and every
 * tree a test mounted taken down after it.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(async () => {
  await unmountAll();
});

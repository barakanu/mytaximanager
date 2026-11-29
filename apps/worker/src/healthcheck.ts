/**
 * The worker image's HEALTHCHECK: exits 0 while the heartbeat is fresh.
 *
 * Its own entry (`dist/healthcheck.js`), so the check neither boots a second
 * scheduler nor loads anything `main.js` does. See `liveness.ts`.
 */

import { statSync } from "node:fs";
import { HEARTBEAT_MAX_AGE_MS, heartbeatIsFresh } from "./liveness";

const file = process.env.WORKER_HEARTBEAT_FILE;
if (!file) {
  console.error("WORKER_HEARTBEAT_FILE is not set; nothing to check");
  process.exit(1);
}

try {
  const fresh = heartbeatIsFresh(statSync(file).mtimeMs, Date.now(), HEARTBEAT_MAX_AGE_MS);
  if (!fresh)
    console.error(`no scheduler tick in the last ${HEARTBEAT_MAX_AGE_MS / 60_000} minutes`);
  process.exit(fresh ? 0 : 1);
} catch {
  console.error("no heartbeat yet");
  process.exit(1);
}

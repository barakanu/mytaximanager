import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { resetCredentialAdmissionForTests } from "@mtm/platform/security";
import { disconnectPrisma } from "@mtm/database";
import { resetMessageCacheForTests } from "@mtm/platform/i18n";
import { resetStorageProbeCache } from "../../src/ops/health";
import { resetEmailTransportForTests } from "../../src/notifications/email";
import { resetPushConfigForTests } from "../../src/notifications/push";
import { useObjectRemoverForTests } from "../../src/evidence/object-deletions";
import { resetAuthPressureForTests } from "../../src/identity/sign-in-limit";
import { resetFleetSettingsCache } from "../../src/shared/fleet-settings";
import { resetOperatingTermsCache } from "../../src/shared/terms";
import { restoreClock } from "./clock";

/**
 * Loaded after `setup.ts`, before every test file: what one test leaves in the
 * process is gone before the next begins, and every test starts on the
 * suite's clock (`clock.ts`), at `NOW`.
 *
 * The suite shares one module graph across files (`isolate: false`). A clock
 * moved and never put back, an environment variable stubbed, a cached set of
 * operating terms, a push sender or an object remover swapped in — each used to
 * survive into whichever file ran next, and a test passed or failed depending
 * on the order the files happened to run in. Each file still sets up what it
 * needs in its own `beforeEach`; this only guarantees it starts from nothing.
 *
 * Imported in its own setup file, after `setup.ts` has loaded the environment:
 * imports are hoisted, so these modules would otherwise load before it.
 *
 * A module that grows state of its own adds its reset here.
 */
restoreClock();
beforeEach(restoreClock);

afterEach(() => {
  restoreClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();

  resetOperatingTermsCache();
  resetFleetSettingsCache();
  resetMessageCacheForTests();
  resetStorageProbeCache();
  resetEmailTransportForTests();
  resetPushConfigForTests();
  useObjectRemoverForTests(null);
  resetCredentialAdmissionForTests();
  resetAuthPressureForTests();
});

/**
 * The one disconnect: after each file, the pool it used is closed and
 * forgotten, and the next file's first query opens a fresh one — never a
 * client some earlier file closed.
 */
afterAll(disconnectPrisma);

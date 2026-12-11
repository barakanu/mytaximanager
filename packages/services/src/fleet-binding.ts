/**
 * Fleet and actor context for the web request boundary.
 *
 * Kept off the main `@mtm/services` barrel so unit tests that mock that
 * surface do not have to stub the AsyncLocalStorage helpers the app installs
 * once at load (`apps/web/src/lib/active-fleet.ts`).
 */
export {
  clearFleet,
  currentActorId,
  currentFleetId,
  enterActor,
  enterFleet,
  setActorIdResolver,
  setFleetIdResolver,
} from "@mtm/database";

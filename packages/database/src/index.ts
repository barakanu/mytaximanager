/**
 * The schema, the migrations and the generated client, in one place, and the
 * one reading of what the database refused (`refusals.ts`).
 *
 * The services hold this client — Prisma by default, raw SQL where a lock, an
 * aggregate or a `RETURNING` asks for it — and the web app and the worker
 * reach the database only through them (the layers table). The owner's tools
 * are `@mtm/database/owner`.
 */

export { PrismaClient, Prisma } from "./generated/prisma/client";
// The row types a service names in a signature; the rest stay behind `Prisma`.
export type {
  AssignmentModel,
  DriverModel,
  DriverSuspensionModel,
  FleetSettingsModel,
  LogEntryModel,
  MotorcycleModel,
  MotorcyclePaperModel,
  DriverPaperModel,
  MotorcycleStandDownModel,
  MotorcycleTermsModel,
  PlatformSettingsModel,
  WorkingWeekModel,
} from "./generated/prisma/models";
export { createPrismaClient, prisma, disconnectPrisma } from "./client";
export {
  clearFleet,
  currentFleetId,
  enterFleet,
  runWithFleet,
  setFleetIdResolver,
} from "./fleet-session";
export { currentActorId, enterActor, runWithActor, setActorIdResolver } from "./actor-session";
export { LEGACY_FLEET_ID } from "./fleets";
export { tryAcquireSessionAdvisoryLock, type SessionAdvisoryLock } from "./advisory-lock";
// The one place Prisma's error shapes are read: what the database refused.
export {
  activityStartRefusal,
  isPermanentDatabaseRefusal,
  isUniqueViolation,
  violatesConstraint,
} from "./refusals";
// The owner's tools (truncate, break-glass, `executeAsOwner`) are not here:
// they are `@mtm/database/owner`, which the application layers may not import.

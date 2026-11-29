/**
 * The schema owner's tools: `@mtm/database/owner`.
 *
 * Everything here connects with `DATABASE_ADMIN_URL`, the role that owns the
 * tables and could disable the triggers that keep the ledger append-only. It is
 * a subpath of its own, not part of the package index, so the boundary is
 * something lint enforces rather than a comment: `packages/services/src`,
 * `apps/web/src` and `apps/worker/src` may not import it (`oxlint.config.ts`).
 *
 * Its callers are the fixtures that truncate between tests, the maintenance
 * scripts in `scripts/`, the operating-terms writer, the first-manager
 * bootstrap, who runs the platform and the break-glass password reset.
 */

export { truncateOperationalTables } from "./truncate";
export { cloneDisposableDatabases } from "./clone-databases";
export { ledgerSchemaIsPresent } from "./schema-present";
export { executeAsOwner } from "./execute";
export { closeOwnerPools } from "./pool";
export { BreakGlassRefused, resetPasswordAsOwner } from "./break-glass";
export {
  PlatformOperatorRefused,
  grantPlatformOperatorAsOwner,
  listPlatformOperatorsAsOwner,
  revokePlatformOperatorAsOwner,
} from "./platform-operators";
export { BootstrapManagerRefused, bootstrapFirstManager } from "./bootstrap-manager";
export { attemptBackupWrite, BackupRoleRefused, provisionBackupRole } from "./backup-role";
export { upsertOperatingTerms } from "./terms";

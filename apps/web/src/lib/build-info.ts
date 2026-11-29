import "server-only";

/**
 * Build identity baked into the web bundle at compile time.
 *
 * Values come from `next.config.ts` (`env.MTM_BUILD_*`), which resolves them
 * through `resolve-build-info.ts`. Reading `process.env` here after the fact
 * is what Next inlines — do not re-probe git at request time.
 */

export type BuildInfo = {
  /** Semver from the workspace root `package.json`, unless overridden. */
  version: string;
  /** Full commit SHA, or `"unknown"` when the builder had no history. */
  commit: string;
  /** Short form shown on screen (seven hex digits). */
  commitShort: string;
  /** License field from `package.json` (AGPL-3.0-only). */
  license: string;
  /** ISO-8601 instant the bundle was compiled. */
  builtAt: string;
  /** Where this build's source can be read (AGPL-3.0 §13), or null. */
  sourceUrl: string | null;
};

function shortCommit(commit: string): string {
  if (commit === "unknown" || commit.length < 7) return commit;
  return commit.slice(0, 7);
}

/** The build this process is serving. Stable for the life of the bundle. */
export function getBuildInfo(): BuildInfo {
  const commit = process.env.MTM_BUILD_COMMIT || "unknown";
  return {
    version: process.env.MTM_BUILD_VERSION || "0.0.0",
    commit,
    commitShort: shortCommit(commit),
    license: process.env.MTM_BUILD_LICENSE || "AGPL-3.0-only",
    builtAt: process.env.MTM_BUILD_TIME || "",
    sourceUrl: process.env.MTM_BUILD_SOURCE_URL || null,
  };
}

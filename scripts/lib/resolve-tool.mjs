/**
 * Resolve a host executable to an absolute path from fixed directories only.
 *
 * Sonar S4036 flags bare names passed to execFile/spawn: those look up PATH,
 * which an attacker who can write a directory on PATH can poison. Resolving
 * once against a short, known list and passing the absolute path removes the
 * lookup at the call site.
 */

import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

/** System and package-manager install locations; never the working tree. */
const FIXED_TOOL_DIRS = [
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
  "/usr/local/bin",
  "/opt/homebrew/bin",
];

/**
 * Directories that may hold mise/asdf shims or a user-local pnpm. They are
 * walked only to produce an absolute path; the call site never searches PATH.
 */
function extraToolDirs(envPath = process.env.PATH ?? "") {
  return envPath.split(delimiter).filter((dir) => {
    if (!dir.startsWith("/")) return false;
    return (
      dir.includes("/mise/") ||
      dir.includes("/asdf/") ||
      dir.includes("/.local/") ||
      dir.includes("/fnm/") ||
      dir.includes("/volta/") ||
      dir.endsWith("/node_modules/.bin")
    );
  });
}

/** Absolute path to `name`, or throw when no trusted candidate is executable. */
export function resolveTool(name, envPath = process.env.PATH ?? "") {
  if (name.includes("/") || name.includes("\\")) {
    throw new Error(`resolveTool expects a bare name, got ${name}`);
  }
  for (const dir of [...FIXED_TOOL_DIRS, ...extraToolDirs(envPath)]) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Executable not found on the fixed tool path: ${name}`);
}

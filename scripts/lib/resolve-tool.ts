/**
 * Resolve a host executable to an absolute path from fixed directories only.
 * Mirrors `resolve-tool.mjs` for TypeScript call sites (e2e, database scripts).
 */

import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

const FIXED_TOOL_DIRS = [
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
  "/usr/local/bin",
  "/opt/homebrew/bin",
] as const;

function extraToolDirs(envPath = process.env.PATH ?? ""): string[] {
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
export function resolveTool(name: string, envPath = process.env.PATH ?? ""): string {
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

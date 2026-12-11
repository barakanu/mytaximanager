/**
 * How a script in `scripts/` runs: as the program `node` was asked to start,
 * and never when a test imports it for its helpers.
 *
 * Every check used to guard its entry itself, and the guard was spelled four
 * ways — one of which matched any file of the same name anywhere, and one of
 * which threw when there was no argv[1] at all — while exits were spelled
 * three: `process.exit(code)`, `process.exitCode = 1`, and a return value
 * nobody read. Now each script ends with
 *
 *   await runMain(import.meta.url, main);
 *
 * and its `main(args)` answers the exit code: 0 when all is well, 1 for a
 * finding, 64 for a usage error (sysexits' EX_USAGE). Nothing calls
 * `process.exit`, so whatever was written reaches the terminal before the
 * process ends.
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Whether the module at `moduleUrl` is the file `node` was asked to run. */
export function isEntryPoint(moduleUrl, argv = process.argv) {
  const [, script] = argv;
  if (!script) return false;
  // macOS exposes /var as a symlink to /private/var. `import.meta.url` is the
  // real path; `process.argv[1]` is often the symlink. Compare real paths.
  let file;
  try {
    file = realpathSync(resolve(script));
  } catch {
    file = resolve(script);
  }
  return moduleUrl === pathToFileURL(file).href;
}

/**
 * Runs `main` with the program's arguments when `moduleUrl` is the program,
 * and sets the exit code it answers. Does nothing when the module is imported.
 */
export async function runMain(moduleUrl, main, argv = process.argv) {
  if (!isEntryPoint(moduleUrl, argv)) return;
  process.exitCode = (await main(argv.slice(2))) ?? 0;
}

/** The usage error's exit code (sysexits.h, EX_USAGE). */
export const USAGE = 64;

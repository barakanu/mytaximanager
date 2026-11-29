/**
 * Bundles the scheduler for the production image.
 *
 * Workspace packages are inlined. Native / binary-heavy modules stay external
 * and are installed into the runtime image alone, so the worker container does
 * not ship the monorepo or Next.js.
 *
 * Split rather than emitted as one file. A message catalogue is loaded only
 * in the language of whoever is being written to, and inlining every catalogue
 * meant a worker parsed all of them on every start. Splitting leaves those on
 * disk and off the boot path.
 *
 * Deliberately not minified: the operator reading a stack trace at three in
 * the morning is the same person who owns the fleet, and there is no bandwidth
 * to save on a file that never leaves the machine.
 */

import * as esbuild from "esbuild";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const outdir = join(root, "dist");

// A stale chunk from a previous build is a file nothing imports and nobody
// notices, right up until it is the one that gets copied into an image.
rmSync(outdir, { recursive: true, force: true });

const result = await esbuild.build({
  absWorkingDir: root,
  // The HEALTHCHECK is an entry of its own: checking must not boot a scheduler.
  entryPoints: {
    main: join(root, "src", "main.ts"),
    healthcheck: join(root, "src", "healthcheck.ts"),
  },
  outdir,
  bundle: true,
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Keep packages that ship native bindings or large optional trees out of the
  // bundle; the Docker runtime layer installs exactly these.
  external: ["pg", "pg-native", "@prisma/client", "@prisma/client/*", "@prisma/adapter-pg"],
  // dotenv and other CJS deps call `require("fs")`; ESM output needs a bridge.
  banner: {
    js: "import { createRequire as __mtmCreateRequire } from 'node:module'; const require = __mtmCreateRequire(import.meta.url);",
  },
  loader: { ".json": "json" },
  metafile: true,
  logLevel: "info",
});

const [file, entry] =
  Object.entries(result.metafile.outputs).find(([name]) => name.endsWith("/main.js")) ?? [];
if (entry) {
  const total = Object.values(result.metafile.outputs).reduce((sum, out) => sum + out.bytes, 0);
  console.info(
    `${file}: ${(entry.bytes / 1024).toFixed(0)} KB on the boot path, ` +
      `${((total - entry.bytes) / 1024).toFixed(0)} KB in chunks loaded on demand`,
  );
}

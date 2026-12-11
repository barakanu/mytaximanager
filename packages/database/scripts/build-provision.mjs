/**
 * Bundles the owner-side scripts for the migrate image.
 *
 * Migrations still need the Prisma CLI; these are the only TypeScript the
 * one-shot migrate container has to run: after every deploy, the one
 * provisioning run (application role, operating terms, backup role); by hand,
 * the first-manager bootstrap, the break-glass password reset, who runs
 * the platform.
 */

import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = join(root, "dist");

mkdirSync(outdir, { recursive: true });

await esbuild.build({
  absWorkingDir: root,
  entryPoints: {
    provision: join(root, "scripts", "provision.ts"),
    "reset-password": join(root, "scripts", "reset-password.ts"),
    "platform-operator": join(root, "scripts", "platform-operator.ts"),
    "bootstrap-manager": join(root, "scripts", "bootstrap-manager.ts"),
  },
  outdir,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // pg is provided by the migrate image; dotenv is only used for local runs and
  // must not be inlined — bundling it as ESM breaks on `require("fs")`.
  external: ["pg", "pg-native", "dotenv"],
  logLevel: "info",
});

/**
 * Keeps the worker and migrate images' dependencies in step with the workspace.
 *
 * Both images install from a small pnpm project of their own — the worker
 * bundle leaves `pg` and Prisma external, the migrate image needs the Prisma
 * CLI — so they do not carry the monorepo's `node_modules`. Each project is a
 * manifest, a `pnpm-lock.yaml` and a `pnpm-workspace.yaml` beside it, and the
 * Dockerfile installs with `pnpm install --frozen-lockfile`, which refuses a
 * lockfile that disagrees with its manifest.
 *
 * That leaves one way to drift: a dependency moved in the workspace and not in
 * an image, so the code is tested against one Prisma and shipped with another.
 * This refuses that, and a lockfile that no longer matches its manifest. It
 * also holds an image project's `overrides` to the workspace's: a version
 * pinned past an advisory has two copies, one in each `pnpm-workspace.yaml`.
 * And it refuses an npm lockfile beside either manifest: pnpm is the one
 * package manager, and a second lockfile is a second answer to what ships.
 *
 *   node scripts/check-image-deps.mjs         check
 *   node scripts/check-image-deps.mjs --fix   align the image projects on the
 *                                             workspace and relock them (network)
 *
 * Pure helpers are exported so `scripts/check-image-deps.test.mjs` can pin the
 * rules without touching the file system.
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, parseDocument } from "yaml";
import { resolveTool } from "./lib/resolve-tool.mjs";
import { runMain } from "./lib/run-main.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export const IMAGE_MANIFESTS = ["apps/worker/docker", "packages/database/docker"];

/**
 * Every exact version the workspace declares for each package name. A pin
 * written as `catalog:` is the catalog's version (`pnpm-workspace.yaml`).
 */
export function workspaceVersions(manifests, catalog = {}) {
  const versions = new Map();
  for (const { path, manifest } of manifests) {
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, pin] of Object.entries(manifest[field] ?? {})) {
        if (pin.startsWith("workspace:")) continue;
        const version = pin === "catalog:" ? catalog[name] : pin;
        if (!version)
          throw new Error(`${path}: ${name} is "catalog:" but the catalog has no entry`);
        const seen = versions.get(name) ?? [];
        seen.push({ path, version });
        versions.set(name, seen);
      }
    }
  }
  return versions;
}

/**
 * What `pnpm-workspace.yaml` pins for everyone: the catalog a manifest points
 * at with `catalog:`, and the transitive overrides an image project mirrors.
 */
function workspacePins(workspaceYaml) {
  const parsed = parseYaml(workspaceYaml) ?? {};
  return { catalog: parsed.catalog ?? {}, overrides: parsed.overrides ?? {} };
}

/** The version a lockfile entry resolved to, without the peers pnpm writes after it. */
function resolved(version) {
  if (typeof version !== "string") return undefined;
  const cut = version.indexOf("(");
  return cut === -1 ? version : version.slice(0, cut);
}

/** Every version of `name` a pnpm lockfile holds, from its `packages` keys. */
function lockedVersionsOf(lockfile, name) {
  return Object.keys(lockfile.packages ?? {})
    .filter((key) => key.startsWith(`${name}@`))
    .map((key) => key.slice(name.length + 1));
}

/**
 * Problems with one image project; empty when it is sound.
 *
 * @param {string} dir The project, named as `IMAGE_MANIFESTS` names it.
 * @param {object} manifest Its `package.json`.
 * @param {object | null} lockfile Its `pnpm-lock.yaml`, parsed, or null when there is none.
 * @param {Map<string, {path: string, version: string}[]>} versions What the workspace pins.
 * @param {Record<string, string>} overrides The workspace's overrides.
 * @param {Record<string, string>} mirrored The project's own (`pnpm-workspace.yaml`).
 */
export function problemsWith(dir, manifest, lockfile, versions, overrides = {}, mirrored = {}) {
  const problems = [];
  const declared = manifest.dependencies ?? {};

  for (const [name, version] of Object.entries(declared)) {
    const inWorkspace = versions.get(name);
    if (!inWorkspace) {
      problems.push(`${dir}: ${name} is not a dependency of any workspace package`);
      continue;
    }
    for (const seen of inWorkspace) {
      if (seen.version !== version) {
        problems.push(`${dir}: ${name}@${version}, but ${seen.path} declares ${seen.version}`);
      }
    }
  }

  if (!lockfile) {
    problems.push(`${dir}: pnpm-lock.yaml is missing`);
    return problems;
  }
  const locked = lockfile.importers?.["."]?.dependencies ?? {};
  const lockedFor = Object.fromEntries(
    Object.entries(locked).map(([name, entry]) => [name, entry.specifier]),
  );
  if (JSON.stringify(sorted(lockedFor)) !== JSON.stringify(sorted(declared))) {
    problems.push(`${dir}: pnpm-lock.yaml was written for other dependencies than package.json`);
  }
  for (const [name, version] of Object.entries(declared)) {
    const installed = resolved(locked[name]?.version);
    if (installed !== version) {
      problems.push(
        `${dir}: pnpm-lock.yaml locks ${name}@${installed ?? "nothing"}, not ${version}`,
      );
    }
  }

  for (const [name, version] of Object.entries(mirrored)) {
    if (overrides[name] !== version) {
      problems.push(
        `${dir}: overrides ${name}@${version}, but the workspace overrides ${overrides[name] ?? "nothing"}`,
      );
    }
  }
  for (const [name, version] of Object.entries(overrides)) {
    const installed = lockedVersionsOf(lockfile, name);
    if (installed.length === 0) continue; // this image's tree never pulls it in
    if (mirrored[name] !== version) {
      problems.push(
        `${dir}: the workspace overrides ${name}@${version}, but pnpm-workspace.yaml does not`,
      );
    }
    for (const other of installed.filter((one) => one !== version)) {
      problems.push(
        `${dir}: pnpm-lock.yaml resolves ${name} at ${other}, not the overridden ${version}`,
      );
    }
  }
  return problems;
}

function sorted(record) {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function workspaceManifests() {
  const found = [];
  for (const group of ["apps", "packages"]) {
    for (const entry of readdirSync(join(root, group), { withFileTypes: true })) {
      const path = join(group, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(join(root, path))) {
        found.push({ path, manifest: readJson(join(root, path)) });
      }
    }
  }
  return found;
}

function main(args) {
  const fix = args.includes("--fix");
  const { catalog, overrides } = workspacePins(
    readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"),
  );
  const versions = workspaceVersions(workspaceManifests(), catalog);
  const problems = [];

  for (const dir of IMAGE_MANIFESTS) {
    const manifestPath = join(root, dir, "package.json");
    const lockPath = join(root, dir, "pnpm-lock.yaml");
    const settingsPath = join(root, dir, "pnpm-workspace.yaml");
    const manifest = readJson(manifestPath);

    if (fix) {
      for (const name of Object.keys(manifest.dependencies ?? {})) {
        const [first] = versions.get(name) ?? [];
        if (first) manifest.dependencies[name] = first.version;
      }
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      // Deliberately only the keys the project already has: whether this
      // image's tree needs an override at all is a question only its
      // pre-relock lockfile can answer, so that case is reported, not fixed.
      // Through the document, so the file keeps the comments that say why.
      const settings = parseDocument(readFileSync(settingsPath, "utf8"));
      for (const name of Object.keys(settings.get("overrides")?.toJSON() ?? {})) {
        if (overrides[name]) settings.setIn(["overrides", name], overrides[name]);
        else settings.deleteIn(["overrides", name]);
      }
      writeFileSync(settingsPath, String(settings));
      execFileSync(resolveTool("pnpm"), ["install", "--lockfile-only"], {
        cwd: join(root, dir),
        stdio: "inherit",
      });
    }

    if (existsSync(join(root, dir, "package-lock.json"))) {
      problems.push(`${dir}: package-lock.json: pnpm is the one package manager, delete it`);
    }
    const lockfile = existsSync(lockPath) ? parseYaml(readFileSync(lockPath, "utf8")) : null;
    const mirrored = parseYaml(readFileSync(settingsPath, "utf8"))?.overrides ?? {};
    problems.push(...problemsWith(dir, manifest, lockfile, versions, overrides, mirrored));
  }

  if (problems.length > 0) {
    console.error("Image dependencies are out of step with the workspace:\n");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      `\nRun \`node ${relative(process.cwd(), fileURLToPath(import.meta.url))} --fix\`, then commit what it changed.`,
    );
    return 1;
  }
  console.info(`Image dependencies match the workspace (${IMAGE_MANIFESTS.join(", ")}).`);
  return 0;
}

await runMain(import.meta.url, main);

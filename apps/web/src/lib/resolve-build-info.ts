/**
 * Resolves the build identity that the footer and health diagnostics show.
 *
 * Called from `next.config.ts` at config load, so the values are baked into
 * the bundle through `env`. A Docker image has no `.git` (see `.dockerignore`),
 * so the commit must arrive as `MTM_GIT_SHA` from the builder; locally and in
 * CI, git or `GITHUB_SHA` fill it in when the flag is unset.
 */
import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute git binary from fixed dirs only (Sonar S4036). */
function gitBinary(): string {
  for (const candidate of ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"]) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error("git not found on the fixed tool path");
}

export type ResolvedBuildInfo = {
  version: string;
  commit: string;
  license: string;
  builtAt: string;
  /** Where this build's source can be read, or null when nothing names one. */
  sourceUrl: string | null;
};

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

type Manifest = {
  version?: string;
  license?: string;
  /** npm allows a bare string or `{ type, url }`. */
  repository?: string | { url?: string };
};

/** The fields the footer reads off the workspace manifest, read once. */
function readManifest(): Manifest {
  return JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as Manifest;
}

function commitFromGit(): string | null {
  try {
    return execFileSync(gitBinary(), ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** First non-empty string among the candidates, or null. */
function firstPresent(...candidates: Array<string | undefined>): string | null {
  for (const value of candidates) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/**
 * A builder's timestamp as an ISO instant, or null when it is not one.
 *
 * `--build-arg MTM_BUILD_TIME="$(date)"` arrives as a locale string; baked in
 * as typed, it would reach every page's footer as an invalid date.
 */
function instantOf(value: string | null): string | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/**
 * Identity of the build about to be (or just) compiled.
 *
 * Prefer an explicit override, then the host's usual CI / PaaS names, then a
 * local `git` probe. An image built without any of those keeps `"unknown"`
 * rather than inventing a hash.
 */
export function resolveBuildInfo(
  env: Record<string, string | undefined> = process.env,
): ResolvedBuildInfo {
  const manifest = readManifest();
  const version = firstPresent(env.MTM_BUILD_VERSION, manifest.version) ?? "0.0.0";
  const license = firstPresent(env.MTM_BUILD_LICENSE, manifest.license) ?? "MIT";
  const commit =
    firstPresent(env.MTM_GIT_SHA, env.MTM_BUILD_COMMIT, env.GITHUB_SHA, env.SOURCE_COMMIT) ??
    commitFromGit() ??
    "unknown";
  const builtAt = instantOf(firstPresent(env.MTM_BUILD_TIME)) ?? new Date().toISOString();
  const sourceUrl = sourceOf(env, manifest, commit);

  return { version, commit, license, builtAt, sourceUrl };
}

/** An https URL without its trailing slash, or null for anything else. */
function httpsUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === "https:" ? url.href.replace(/\/$/, "") : null;
}

/**
 * Where a network user can read the source of this build.
 *
 * The footer links to that source. `MTM_SOURCE_URL` is taken as given: a
 * deployment that serves modified code points it at its own copy. Otherwise
 * the repository is the one a GitHub Actions build runs in — so a fork's CI
 * points at the fork, not here — or the manifest's `repository`, and the link
 * opens its tree at this commit when the commit is a full hash.
 *
 * Only https survives: the value becomes an `href`, and a `javascript:` URL
 * typed into a build variable must never be one.
 */
function sourceOf(
  env: Record<string, string | undefined>,
  manifest: Manifest,
  commit: string,
): string | null {
  const explicit = firstPresent(env.MTM_SOURCE_URL);
  if (explicit !== null) return httpsUrl(explicit);

  const github =
    env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY
      ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`
      : undefined;
  const declared =
    typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const candidate = firstPresent(github, declared);
  if (candidate === null) return null;
  const repository = httpsUrl(candidate.replace(/^git\+/, "").replace(/\.git$/, ""));
  if (repository === null) return null;
  return /^[0-9a-f]{40}$/.test(commit) ? `${repository}/tree/${commit}` : repository;
}

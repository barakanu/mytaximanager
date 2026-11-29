/**
 * The CHANGELOG section for one version — the body of a GitHub Release.
 *
 *   node scripts/changelog-section.mjs 0.3.0 > release-notes.md
 *
 * `release.yml` runs this before it builds anything: a tag whose version has no
 * section, or a section with nothing under it, stops the release. The note is
 * the only place a release says what changed, and "write it afterwards" is how
 * a release ends up with no note at all.
 *
 * The format is Keep a Changelog as this file writes it: `## [0.3.0] - 2026-09-25`
 * down to the next `## ` heading, link definitions at the end excluded.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { USAGE, runMain } from "./lib/run-main.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The body of the section for `version`, or null when there is none.
 *
 * @param {string} changelog The whole file.
 * @param {string} version A bare version, without the `v`.
 * @returns {string | null}
 */
export function sectionFor(changelog, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(`^## \\[${escaped}\\](?: - .*)?$`, "m");
  const start = heading.exec(changelog);
  if (start === null) return null;

  const after = changelog.slice(start.index + start[0].length);
  const next = /^## /m.exec(after);
  const body = (next === null ? after : after.slice(0, next.index))
    // Link definitions live at the end of the file, under no heading.
    .replace(/^\[[^\]]+\]:\s*\S+$/gm, "")
    .trim();
  return body === "" ? null : body;
}

function main([version]) {
  if (!version) {
    console.error("Usage: node scripts/changelog-section.mjs <version>");
    return USAGE;
  }
  const wanted = version.replace(/^v/, "");
  const section = sectionFor(readFileSync(join(root, "CHANGELOG.md"), "utf8"), wanted);
  if (section === null) {
    console.error(
      `CHANGELOG.md has no section with anything under it for ${wanted}. ` +
        `A release note is written before the tag is pushed: add "## [${wanted}] - <date>" ` +
        "with what changed, and move the [Unreleased] entries into it.",
    );
    return 1;
  }
  process.stdout.write(`${section}\n`);
  return 0;
}

await runMain(import.meta.url, main);

/**
 * The licence texts of every production dependency, as one file.
 *
 *   pnpm licenses list --recursive --prod --json \
 *     | node scripts/third-party-licenses.mjs > THIRD_PARTY_LICENSES.txt
 *
 * (`pnpm third-party:licenses` is that pipeline.)
 *
 * The images ship third-party code without its licence files: Next traces the
 * web bundle down to the modules it loads, and esbuild inlines what the worker
 * and the provisioner import. Most of those licences (MIT, ISC, BSD,
 * Apache-2.0) ask that their text travel with every copy, so the Dockerfile
 * runs this over the workspace install and puts the result in each Node image,
 * beside the project's own LICENSE.
 *
 * The inventory is pnpm's: the dependencies the lockfile resolves for what
 * ships, on the platform the install was made for. It arrives on standard
 * input, so this script starts no program and only reads the directories the
 * report names. Nothing is committed, so nothing drifts when a dependency
 * moves; the hand-written summary is THIRD_PARTY_NOTICES.md.
 *
 * Pure helpers are exported so `scripts/third-party-licenses.test.mjs` can pin
 * the format without an install.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runMain, USAGE } from "./lib/run-main.mjs";

/**
 * What a package calls the file that carries its terms: LICENSE or LICENCE,
 * COPYING, NOTICE (Apache-2.0 asks for it), a copyright notice, and the
 * notices a prebuilt binary ships for what it links. A suffix names the
 * licence (`LICENSE-MIT`); the extension is prose or none, so a source file
 * that happens to start with the word (`licenses.js`) is not one.
 */
const LICENCE_FILE =
  /^(licen[cs]e|copying|notice|copyrightnotice|third[-_]party[-_]notices)(-[a-z0-9]+)*(\.(md|txt|markdown))?$/i;

/** The licence files among a directory's entries, in a stable order. */
export function licenceFilesIn(names) {
  return names.filter((name) => LICENCE_FILE.test(name)).sort((a, b) => a.localeCompare(b));
}

/**
 * pnpm's report as it was written, or null when the text is not one: the
 * pipeline's left side failed and wrote nothing, or wrote something else.
 */
export function reportFrom(text) {
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    return null;
  }
  return report !== null && typeof report === "object" && !Array.isArray(report) ? report : null;
}

/**
 * pnpm's report, flattened: one row per installed copy, sorted by name and
 * version. The report groups packages by licence and gives each a list of
 * versions beside the list of directories they were installed in.
 */
export function packagesOf(report) {
  return Object.values(report)
    .flat()
    .flatMap((entry) =>
      entry.paths.map((path, index) => ({
        name: entry.name,
        version: entry.versions[index] ?? entry.versions[0],
        licence: entry.license,
        homepage: entry.homepage ?? "",
        path,
      })),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const RULE = "=".repeat(78);

/**
 * The file. `filesOf(path)` answers the licence files of one package as
 * `{ name, text }`; a package that ships none is still listed, with the
 * licence its manifest declares, so the inventory stays complete.
 */
export function render(packages, filesOf) {
  const sections = packages.map((pkg) => {
    const heading = [
      RULE,
      `${pkg.name} ${pkg.version}`,
      `Licence: ${pkg.licence}`,
      ...(pkg.homepage ? [pkg.homepage] : []),
      RULE,
    ].join("\n");
    const files = filesOf(pkg.path);
    const body =
      files.length === 0
        ? "The package ships no licence file; the licence above is the one its manifest declares."
        : files
            .map(({ name, text }) => (files.length > 1 ? `[${name}]\n\n` : "") + text.trim())
            .join("\n\n");
    return `${heading}\n\n${body}\n`;
  });

  return [
    "Third-party software in MyTaxiManager",
    "",
    "The production dependencies of this build, each with the licence its package",
    "declares and the licence files it ships. Written at build time by",
    "scripts/third-party-licenses.mjs from the installed packages. MyTaxiManager's",
    "own licence is the LICENSE file beside this one.",
    "",
    ...sections,
  ].join("\n");
}

function licenceFilesOf(path) {
  return licenceFilesIn(readdirSync(path)).map((name) => ({
    name,
    text: readFileSync(join(path, name), "utf8"),
  }));
}

const EXPECTS =
  "third-party-licenses: expects the output of `pnpm licenses list --recursive --prod --json` on standard input.";

/**
 * All of standard input. Read as a stream: a pipe whose writer has not written
 * yet answers EAGAIN to `readFileSync(0)`.
 */
async function standardInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  // A terminal on standard input means nothing was piped: say so rather than
  // wait for somebody to type a report.
  if (process.stdin.isTTY) {
    console.error(EXPECTS);
    return USAGE;
  }
  const report = reportFrom(await standardInput());
  if (report === null) {
    console.error(EXPECTS);
    return 1;
  }
  const packages = packagesOf(report);
  if (packages.length === 0) {
    console.error("third-party-licenses: pnpm reported no production dependency; is it installed?");
    return 1;
  }
  process.stdout.write(render(packages, licenceFilesOf));
  return 0;
}

await runMain(import.meta.url, main);

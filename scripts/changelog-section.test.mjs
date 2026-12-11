import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sectionFor } from "./changelog-section.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const changelog = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "### Added",
  "",
  "- something not released yet",
  "",
  "## [0.3.0] - 2026-09-25",
  "",
  "### Added",
  "",
  "- the papers screen",
  "",
  "## [0.2.0] - 2026-09-25",
  "",
  "- the edge",
  "",
  "## [0.1.1]",
  "",
  "## [0.1.0] - 2026-09-19",
  "",
  "- the first one",
  "",
  "[unreleased]: https://example.invalid/compare/v0.3.0...HEAD",
  "[0.1.0]: https://example.invalid/releases/tag/v0.1.0",
  "",
].join("\n");

describe("sectionFor", () => {
  it("reads a version's section down to the next heading", () => {
    assert.equal(sectionFor(changelog, "0.3.0"), "### Added\n\n- the papers screen");
  });

  it("reads the last section without taking the link definitions with it", () => {
    assert.equal(sectionFor(changelog, "0.1.0"), "- the first one");
  });

  it("does not take a longer version for the one asked for", () => {
    assert.equal(sectionFor(changelog, "0.1"), null);
    assert.equal(sectionFor(changelog, "0.3"), null);
  });

  it("refuses a heading with nothing under it", () => {
    assert.equal(sectionFor(changelog, "0.1.1"), null);
  });

  it("refuses a version the file never mentions", () => {
    assert.equal(sectionFor(changelog, "9.9.9"), null);
  });
});

// The gate `release.yml` applies, applied here to the version about to be
// released: a tag is pushed from a checkout whose CHANGELOG already has its
// section, never the other way round.
describe("this repository", () => {
  it("has a release note for the version in package.json", () => {
    const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const section = sectionFor(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
    assert.ok(section, `CHANGELOG.md has no section with anything under it for ${version}`);
  });
});

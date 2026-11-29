import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { problemsWith, workspaceVersions } from "./check-image-deps.mjs";

const workspace = workspaceVersions([
  {
    path: "packages/database/package.json",
    manifest: {
      dependencies: { "@mtm/domain": "workspace:*", pg: "8.23.0" },
      devDependencies: { prisma: "7.10.0" },
    },
  },
]);

/** A pnpm lockfile for one project: its importer, and a package per dependency. */
function lockfileFor(dependencies) {
  const importer = {};
  const packages = {};
  for (const [name, version] of Object.entries(dependencies)) {
    // A peer suffix, as pnpm writes one: the version is what stands before it.
    importer[name] = { specifier: version, version: `${version}(typescript@7.0.2)` };
    packages[`${name}@${version}`] = {};
  }
  return { lockfileVersion: "9.0", importers: { ".": { dependencies: importer } }, packages };
}

describe("workspaceVersions", () => {
  it("collects runtime and development pins, and skips workspace links", () => {
    assert.deepEqual(workspace.get("pg"), [
      { path: "packages/database/package.json", version: "8.23.0" },
    ]);
    assert.equal(workspace.get("prisma")?.[0]?.version, "7.10.0");
    assert.equal(workspace.has("@mtm/domain"), false);
  });

  it("resolves a `catalog:` pin through the catalog", () => {
    const catalogued = workspaceVersions(
      [
        {
          path: "packages/domain/package.json",
          manifest: { devDependencies: { typescript: "catalog:" } },
        },
      ],
      { typescript: "6.0.3" },
    );
    assert.deepEqual(catalogued.get("typescript"), [
      { path: "packages/domain/package.json", version: "6.0.3" },
    ]);
  });

  it("refuses a `catalog:` pin the catalog has no entry for", () => {
    // Otherwise the literal string "catalog:" would be compared against an
    // image manifest's version, and every image would look out of step.
    assert.throws(
      () =>
        workspaceVersions(
          [{ path: "apps/worker/package.json", manifest: { dependencies: { pg: "catalog:" } } }],
          {},
        ),
      /pg is "catalog:" but the catalog has no entry/,
    );
  });
});

describe("problemsWith", () => {
  const manifest = { dependencies: { pg: "8.23.0", prisma: "7.10.0" } };

  it("accepts a manifest and lockfile in step with the workspace", () => {
    const lockfile = lockfileFor(manifest.dependencies);
    assert.deepEqual(problemsWith("image", manifest, lockfile, workspace), []);
  });

  it("refuses an image pinned to another version than the workspace", () => {
    const behind = { dependencies: { pg: "8.22.0", prisma: "7.10.0" } };
    const [problem] = problemsWith("image", behind, lockfileFor(behind.dependencies), workspace);
    assert.match(
      problem ?? "",
      /pg@8\.22\.0, but packages\/database\/package\.json declares 8\.23\.0/,
    );
  });

  it("refuses a dependency the workspace does not have", () => {
    const extra = { dependencies: { ...manifest.dependencies, leftpad: "1.0.0" } };
    const problems = problemsWith("image", extra, lockfileFor(extra.dependencies), workspace);
    assert.ok(problems.some((problem) => /leftpad is not a dependency/.test(problem)));
  });

  it("refuses a missing lockfile", () => {
    assert.deepEqual(problemsWith("image", manifest, null, workspace), [
      "image: pnpm-lock.yaml is missing",
    ]);
  });

  it("refuses a lockfile written for another manifest", () => {
    const stale = lockfileFor({ pg: "8.23.0", prisma: "7.9.0" });
    const problems = problemsWith("image", manifest, stale, workspace);
    assert.ok(problems.some((problem) => /written for other dependencies/.test(problem)));
    assert.ok(problems.some((problem) => /locks prisma@7\.9\.0, not 7\.10\.0/.test(problem)));
  });
});

describe("overrides", () => {
  const overrides = { "deepmerge-ts": "8.0.2" };
  const manifest = { dependencies: { pg: "8.23.0", prisma: "7.10.0" } };
  const lockWith = (version) => {
    const lockfile = lockfileFor(manifest.dependencies);
    lockfile.packages[`deepmerge-ts@${version}`] = {};
    return lockfile;
  };

  it("accepts an image project carrying the workspace's overrides", () => {
    assert.deepEqual(
      problemsWith("image", manifest, lockWith("8.0.2"), workspace, overrides, overrides),
      [],
    );
  });

  it("refuses an override the workspace has moved on from", () => {
    const problems = problemsWith(
      "image",
      manifest,
      lockWith("8.0.2"),
      workspace,
      { "deepmerge-ts": "8.1.0" },
      overrides,
    );
    assert.ok(
      problems.some((problem) =>
        /overrides deepmerge-ts@8\.0\.2, but the workspace overrides 8\.1\.0/.test(problem),
      ),
    );
  });

  it("refuses a lockfile relocked without the override the workspace still pins", () => {
    const problems = problemsWith("image", manifest, lockWith("7.1.5"), workspace, overrides, {});
    assert.ok(
      problems.some((problem) =>
        /the workspace overrides deepmerge-ts@8\.0\.2, but pnpm-workspace\.yaml does not/.test(
          problem,
        ),
      ),
    );
    assert.ok(problems.some((problem) => /resolves deepmerge-ts at 7\.1\.5/.test(problem)));
  });

  it("ignores an override for a package this image's tree never pulls in", () => {
    assert.deepEqual(
      problemsWith("image", manifest, lockfileFor(manifest.dependencies), workspace, {
        mysql2: "3.24.4",
      }),
      [],
    );
  });
});

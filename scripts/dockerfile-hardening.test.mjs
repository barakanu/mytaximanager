/**
 * Holds the Dockerfile to the hardening its images promise.
 *
 * Nothing here builds an image: the file is read stage by stage, each stage
 * with the stages it is built `FROM`, and what a running container inherits is
 * checked on that chain. It catches the edits that quietly undo a guarantee —
 * a stage that forgets to drop root, a long-running image with no health
 * check, a credential baked in as an `ENV`, a package manager carried back into
 * an image that runs (a package manager ships its own dependency tree, which
 * a scanner counts against the image, and nothing calls one at run time;
 * `997c40a` took them out).
 *
 *   node --test scripts/dockerfile-hardening.test.mjs
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Instructions, continuation lines joined, comments and blank lines dropped. */
export function instructionsOf(text) {
  return text
    .replaceAll(/\\\n/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const [keyword, ...rest] = line.split(/\s+/);
      return { keyword: keyword.toUpperCase(), args: rest.join(" ") };
    });
}

/** Stage name → its base and its instructions. An unnamed stage is not addressable. */
export function stagesOf(text) {
  const stages = new Map();
  let current = null;
  for (const instruction of instructionsOf(text)) {
    if (instruction.keyword === "FROM") {
      const [base, as, name] = instruction.args.split(/\s+/);
      current = { base, instructions: [] };
      if (as?.toUpperCase() === "AS" && name) stages.set(name, current);
      continue;
    }
    current?.instructions.push(instruction);
  }
  return stages;
}

/** A stage and the stages it is built from, base first, as a container inherits them. */
export function chainOf(stages, target) {
  const chain = [];
  for (let name = target; stages.has(name); name = stages.get(name).base) {
    chain.unshift({ name, ...stages.get(name) });
  }
  return chain;
}

const instructions = (chain, keyword) =>
  chain.flatMap((stage) => stage.instructions.filter((entry) => entry.keyword === keyword));

/** The user a container of this chain runs as, or root when none is named. */
export function runsAs(chain) {
  return instructions(chain, "USER").at(-1)?.args ?? "root";
}

const ROOT_USERS = /^(root|0)(:|$)/;
/** A name that holds a credential, by how credentials are named: not a flag about them. */
const SECRET_NAME =
  /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?|DSN)$/i;
/** `scheme://user:password@host`: a connection string that carries its password. */
const CREDENTIAL_IN_URL = /:\/\/[^/\s:@]+:[^/\s@]+@/;

/** Names an `ENV` instruction sets, with the value it gives each. */
export function envOf(args) {
  const pairs = [...args.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|\S*)/g)];
  if (pairs.length > 0) return pairs.map(([, name, value]) => ({ name, value }));
  const [name, ...value] = args.split(/\s+/);
  return [{ name, value: value.join(" ") }];
}

/**
 * The package managers the node image ships, each by the tree a scanner reads
 * (npx is npm's), and what brings one back.
 */
const PACKAGE_MANAGERS = {
  npm: /\/usr\/local\/lib\/node_modules\/npm\b/,
  corepack: /\/usr\/local\/lib\/node_modules\/corepack\b/,
  yarn: /\/opt\/yarn-/,
};
const BRINGS_BACK =
  /\b(corepack (enable|prepare)|npm (install|i) (-g|--global)|apk add[^&;]*\b(npm|yarn|pnpm)\b)/;

const stages = stagesOf(readFileSync(join(root, "Dockerfile"), "utf8"));

/** The images compose runs, and which of them run for as long as the stack does. */
const RUNNING = {
  runner: { longRunning: true, node: true },
  worker: { longRunning: true, node: true },
  backup: { longRunning: true, node: false },
  migrate: { longRunning: false, node: true },
};

describe("reading a Dockerfile", () => {
  const text = [
    "FROM alpine AS one",
    'ENV A=1 B="two words"',
    "USER 10001",
    "FROM one AS two",
    "RUN apk add \\",
    "  --no-cache tini",
    "ENV LEGACY value here",
  ].join("\n");
  const read = stagesOf(text);

  it("follows a stage to the stages it is built from", () => {
    assert.deepEqual(
      chainOf(read, "two").map((stage) => stage.name),
      ["one", "two"],
    );
    assert.equal(runsAs(chainOf(read, "two")), "10001");
  });

  it("joins continuation lines and reads both spellings of ENV", () => {
    assert.deepEqual(read.get("two").instructions[0], {
      keyword: "RUN",
      args: "apk add --no-cache tini",
    });
    assert.deepEqual(envOf('A=1 B="two words"'), [
      { name: "A", value: "1" },
      { name: "B", value: '"two words"' },
    ]);
    assert.deepEqual(envOf("LEGACY value here"), [{ name: "LEGACY", value: "value here" }]);
  });

  it("tells a credential from a flag about credentials", () => {
    assert.match("POSTGRES_PASSWORD", SECRET_NAME);
    assert.match("SESSION_SECRET", SECRET_NAME);
    assert.match("SOME_DSN", SECRET_NAME);
    assert.doesNotMatch("MTM_REFUSE_FOREIGN_SECRETS", SECRET_NAME);
    assert.match("postgresql://mtm:hunter2@db:5432/x", CREDENTIAL_IN_URL);
    assert.doesNotMatch("http://storage:9000", CREDENTIAL_IN_URL);
  });

  it("runs as root when no stage names a user", () => {
    assert.equal(runsAs(chainOf(stagesOf("FROM alpine AS a\nRUN true"), "a")), "root");
  });
});

describe("the images that run", () => {
  for (const [target, { longRunning, node }] of Object.entries(RUNNING)) {
    const chain = chainOf(stages, target);

    it(`${target} is a stage of the Dockerfile`, () => {
      assert.ok(stages.has(target), `no stage named ${target}`);
    });

    it(`${target} runs as a user of its own, never root`, () => {
      assert.doesNotMatch(runsAs(chain), ROOT_USERS);
      assert.notEqual(runsAs(chain), "root");
    });

    if (longRunning) {
      it(`${target} tells Docker whether it is healthy`, () => {
        assert.ok(instructions(chain, "HEALTHCHECK").length > 0, `${target} has no HEALTHCHECK`);
      });
    }

    it(`${target} bakes in no credential`, () => {
      const baked = instructions(chain, "ENV")
        .flatMap((entry) => envOf(entry.args))
        .filter(({ name, value }) => SECRET_NAME.test(name) || CREDENTIAL_IN_URL.test(value))
        .map(({ name }) => name);
      assert.deepEqual(baked, [], "an ENV every container of the image inherits");
    });

    if (node) {
      it(`${target} carries no package manager`, () => {
        const runs = instructions(chain, "RUN").map((entry) => entry.args);
        const kept = Object.entries(PACKAGE_MANAGERS)
          .filter(([, tree]) => !runs.some((run) => /\brm\b/.test(run) && tree.test(run)))
          .map(([manager]) => manager);
        assert.deepEqual(kept, [], "shipped by the node image and never removed");
        const back = runs.filter((run) => BRINGS_BACK.test(run));
        assert.deepEqual(back, [], "a package manager brought back into a running image");
      });
    } else {
      it(`${target} installs no package manager`, () => {
        const runs = instructions(chain, "RUN").map((entry) => entry.args);
        assert.deepEqual(
          runs.filter((run) => BRINGS_BACK.test(run)),
          [],
        );
      });
    }
  }
});

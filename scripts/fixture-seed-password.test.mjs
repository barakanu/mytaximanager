import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIXTURE_SEED_PASSWORD, seedPasswordForSuite } from "./fixture-seed-password.ts";

describe("seedPasswordForSuite", () => {
  const guessable = (password) => password === "too-easy-to-use";

  it("uses the fixture when none is configured", () => {
    assert.equal(seedPasswordForSuite(undefined, guessable), FIXTURE_SEED_PASSWORD);
    assert.equal(seedPasswordForSuite("", guessable), FIXTURE_SEED_PASSWORD);
  });

  it("replaces a password the books would refuse to stay open on", () => {
    assert.equal(seedPasswordForSuite("too-easy-to-use", guessable), FIXTURE_SEED_PASSWORD);
  });

  it("keeps a password that opens the books, including the fixture itself", () => {
    assert.equal(seedPasswordForSuite("correct-horse-battery", guessable), "correct-horse-battery");
    assert.equal(
      seedPasswordForSuite(FIXTURE_SEED_PASSWORD, () => false),
      FIXTURE_SEED_PASSWORD,
    );
  });
});

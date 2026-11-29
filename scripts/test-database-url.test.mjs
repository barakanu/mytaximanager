import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  databaseName,
  deriveTestUrl,
  fixtureWorkerDatabaseName,
  historyWasRewritten,
  isDisposable,
  isFixtureDisposable,
  redact,
  resolveTestDatabaseUrls,
  testWorkerDatabaseName,
  withDatabaseName,
  withTestWorkerIndex,
} from "./test-database-url.ts";

const DEV = "postgresql://mtm_app:secret@localhost:5434/mytaximanager?schema=public";
const DEV_OWNER = "postgresql://mtm:secret@localhost:5434/mytaximanager?schema=public";
const TEST = "postgresql://mtm_app:secret@localhost:5434/mytaximanager_test?schema=public";
const TEST_OWNER = "postgresql://mtm:secret@localhost:5434/mytaximanager_test?schema=public";

describe("databaseName", () => {
  it("reads the database out of a connection string", () => {
    assert.equal(databaseName(DEV), "mytaximanager");
    assert.equal(databaseName(TEST), "mytaximanager_test");
  });

  it("returns null rather than guessing", () => {
    assert.equal(databaseName(undefined), null);
    assert.equal(databaseName("not a url"), null);
    assert.equal(databaseName("postgresql://user:pw@localhost:5432/"), null);
  });
});

describe("withDatabaseName / deriveTestUrl", () => {
  it("keeps the server, the credentials and the query", () => {
    assert.equal(deriveTestUrl(DEV), TEST);
    assert.equal(withDatabaseName(DEV, "other"), DEV.replace("mytaximanager", "other"));
  });

  it("is idempotent: deriving twice is deriving once", () => {
    assert.equal(deriveTestUrl(deriveTestUrl(DEV)), TEST);
  });

  it("refuses a string that names no database", () => {
    assert.throws(() => deriveTestUrl("postgresql://user:pw@localhost:5432/"), /names none/);
  });
});

describe("worker database names", () => {
  it("gives each integration worker a _test name, and is idempotent", () => {
    assert.equal(testWorkerDatabaseName("mytaximanager_test", 2), "mytaximanager_w2_test");
    assert.equal(
      testWorkerDatabaseName(testWorkerDatabaseName("mytaximanager_test", 2), 3),
      "mytaximanager_w3_test",
    );
    assert.equal(
      withTestWorkerIndex(TEST, 0),
      "postgresql://mtm_app:secret@localhost:5434/mytaximanager_w0_test?schema=public",
    );
  });

  it("refuses to clone a development database for an integration worker", () => {
    assert.throws(() => withTestWorkerIndex(DEV, 0), /does not end in "_test"/);
  });

  it("names an end-to-end clone after its whole template, then the worker", () => {
    assert.equal(fixtureWorkerDatabaseName("mytaximanager_e2e_5", 0), "mytaximanager_e2e_5_w0");
    assert.equal(fixtureWorkerDatabaseName("mytaximanager_test", 1), "mytaximanager_test_w1");
    // Indexing twice is indexing once.
    assert.equal(fixtureWorkerDatabaseName("mytaximanager_test_w1", 3), "mytaximanager_test_w3");
    assert.equal(isFixtureDisposable("postgresql://u:p@h/mytaximanager_e2e_5_w0"), true);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/mytaximanager_test_w1"), true);
    assert.equal(isDisposable("postgresql://u:p@h/mytaximanager_w2_test"), true);
  });

  it("never gives two templates, or the two suites, one clone", () => {
    // The pair that met on `mytaximanager_e2e_w1`, and dropped it under each other.
    const names = ["mytaximanager_test", "mytaximanager_e2e", "mytaximanager_test_e2e"].map(
      (template) => fixtureWorkerDatabaseName(template, 1),
    );
    assert.equal(new Set(names).size, names.length);
    // The integration suite's clone of the same template is another database,
    // and an end-to-end clone is not one that suite would accept.
    assert.notEqual(
      fixtureWorkerDatabaseName("mytaximanager_test", 1),
      testWorkerDatabaseName("mytaximanager_test", 1),
    );
    assert.equal(isDisposable("postgresql://u:p@h/mytaximanager_test_w1"), false);
  });
});

describe("isDisposable", () => {
  it("is the _test suffix and nothing else", () => {
    assert.equal(isDisposable(TEST), true);
    assert.equal(isDisposable(DEV), false);
    // Near misses, all of them somebody's data.
    assert.equal(isDisposable("postgresql://u:p@h/test"), false);
    assert.equal(isDisposable("postgresql://u:p@h/testing"), false);
    assert.equal(isDisposable("postgresql://u:p@h/mytaximanager_testdata"), false);
    assert.equal(isDisposable(undefined), false);
  });
});

describe("isFixtureDisposable", () => {
  it("also accepts the names the end-to-end suite is pointed at", () => {
    assert.equal(isFixtureDisposable(TEST), true);
    // CI's own database, and a worktree agent's.
    assert.equal(isFixtureDisposable("postgresql://u:p@h/mytaximanager_e2e"), true);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/mytaximanager_e2e_local"), true);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/test"), true);
  });

  it("still refuses every name that does not say disposable", () => {
    assert.equal(isFixtureDisposable(DEV), false);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/testing"), false);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/latest"), false);
    assert.equal(isFixtureDisposable("postgresql://u:p@h/mytaximanager_testdata"), false);
    assert.equal(isFixtureDisposable(undefined), false);
  });

  it("is a predicate, not a cursor: asking twice gives the same answer", () => {
    // The pattern is a module-level literal; a `g` flag on it would make the
    // second call start from `lastIndex` and answer false.
    assert.equal(isFixtureDisposable(TEST), true);
    assert.equal(isFixtureDisposable(TEST), true);
  });
});

describe("redact", () => {
  it("never carries the password into a message", () => {
    assert.equal(redact(DEV), "localhost:5434/mytaximanager");
    assert.doesNotMatch(redact(DEV), /secret/);
  });
});

describe("resolveTestDatabaseUrls", () => {
  it("takes the explicit test pair", () => {
    const resolved = resolveTestDatabaseUrls({
      DATABASE_URL: DEV,
      DATABASE_ADMIN_URL: DEV_OWNER,
      TEST_DATABASE_URL: TEST,
      TEST_DATABASE_ADMIN_URL: TEST_OWNER,
    });
    assert.deepEqual(resolved, { url: TEST, adminUrl: TEST_OWNER });
  });

  it("accepts DATABASE_URL when it is already a test database — this is CI", () => {
    const resolved = resolveTestDatabaseUrls({
      DATABASE_URL: TEST,
      DATABASE_ADMIN_URL: TEST_OWNER,
    });
    assert.deepEqual(resolved, { url: TEST, adminUrl: TEST_OWNER });
  });

  it("REFUSES the development database, and names the command that fixes it", () => {
    assert.throws(
      () => resolveTestDatabaseUrls({ DATABASE_URL: DEV, DATABASE_ADMIN_URL: DEV_OWNER }),
      (error) => {
        assert.match(error.message, /Refusing to run the integration suite/);
        assert.match(error.message, /pnpm db:test:setup/);
        assert.doesNotMatch(error.message, /secret/);
        return true;
      },
    );
  });

  it("refuses a TEST_DATABASE_URL aimed at a database that is not disposable", () => {
    assert.throws(
      () => resolveTestDatabaseUrls({ TEST_DATABASE_URL: DEV, TEST_DATABASE_ADMIN_URL: DEV_OWNER }),
      /does not end in "_test"/,
    );
  });

  it("refuses when nothing is set at all", () => {
    assert.throws(() => resolveTestDatabaseUrls({}), /Copy .env.example/);
  });

  it("refuses two roles meeting in different databases", () => {
    assert.throws(
      () =>
        resolveTestDatabaseUrls({
          TEST_DATABASE_URL: TEST,
          TEST_DATABASE_ADMIN_URL: withDatabaseName(TEST_OWNER, "elsewhere_test"),
        }),
      /different databases/,
    );
  });
});

describe("historyWasRewritten", () => {
  it("says yes when a recorded migration is gone from disk", () => {
    assert.equal(historyWasRewritten(["20260909180013_init"], ["20260927000000_baseline"]), true);
  });

  it("says no when every recorded migration is still there", () => {
    assert.equal(
      historyWasRewritten(
        ["20260927000000_baseline"],
        ["20260927000000_baseline", "20260928_next"],
      ),
      false,
    );
  });

  it("says no about a database that has applied nothing yet", () => {
    assert.equal(historyWasRewritten([], ["20260927000000_baseline"]), false);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  Account,
  AuditAction,
  DayKind,
  DebtType,
  DriverStatus,
  ExpenseCategory,
  FleetStatus,
  LedgerEntryKind,
  LogEntryKind,
  MotorcycleStatus,
  PaperKind,
  PaymentMethod,
  PaymentStatus,
  SubscriptionPlan,
  DriverPaperKind,
  RevenueType,
  Role,
  ShortfallReason,
  StandDownReason,
  TaskRecurrence,
  TaskStatus,
  membersOf,
} from "@mtm/domain";

/**
 * Proves the database schema still agrees with the domain's vocabulary.
 *
 * Here, beside the schema and the migrations it reads, rather than in the
 * domain, whose code and tests touch no file. A `.prisma` file cannot import
 * TypeScript, so the enums are necessarily written twice. This test is what makes that
 * duplication safe: it reads the schema and fails the moment the two drift,
 * with a message naming exactly what diverged.
 *
 * Without it, adding a shortfall reason to the domain and forgetting the schema
 * would fail at runtime, in production, on a rainy Tuesday.
 */

const SCHEMA = readFileSync(new URL("./schema.prisma", import.meta.url), "utf8");

/** Every vocabulary the schema holds as a Prisma enum, by the schema's name for it. */
const PRISMA_ENUMS: Record<string, Record<string, string>> = {
  Role,
  FleetStatus,
  MotorcycleStatus,
  DriverStatus,
  RevenueType,
  ShortfallReason,
  ExpenseCategory,
  Account,
  DebtType,
  LedgerEntryKind,
};

/** Members of an enum block, ignoring comments and blank lines. */
function schemaEnumMembers(name: string): string[] {
  const block = new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`, "m").exec(SCHEMA);
  if (!block) throw new Error(`The schema declares no enum named ${name}`);
  return block[1]!
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line.length > 0);
}

describe("the schema and the domain agree on every enum", () => {
  for (const [name, subject] of Object.entries(PRISMA_ENUMS)) {
    it(`${name} has the same members in both`, () => {
      expect(schemaEnumMembers(name).sort()).toEqual(membersOf(subject).sort());
    });
  }

  it("covers every enum the schema declares, so none is left unchecked", () => {
    const declared = [...SCHEMA.matchAll(/^enum\s+(\w+)\s*\{/gm)].map((match) => match[1]!);
    expect(declared.sort()).toEqual(Object.keys(PRISMA_ENUMS).sort());
  });
});

/**
 * Vocabularies held as text with a CHECK rather than a Prisma enum.
 *
 * The schema cannot see them, so the enum block above does not either: the
 * constraint lives only in a migration. Each is read from the last migration
 * that defines it, as the database it runs against holds it.
 */
const MIGRATIONS = new URL("./migrations/", import.meta.url);
const MIGRATION_NAMES = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const MIGRATION_SQL = MIGRATION_NAMES.map((name) =>
  readFileSync(new URL(`${name}/migration.sql`, MIGRATIONS), "utf8"),
);

/** The values the latest `CHECK ("column" IN (...))` of a constraint allows. */
function checkedVocabulary(constraint: string): string[] {
  const definition = new RegExp(
    `ADD CONSTRAINT "${constraint}"\\s+CHECK \\("\\w+" IN \\(([^)]*)\\)\\)`,
    "g",
  );
  const found = MIGRATION_SQL.flatMap((sql) => [...sql.matchAll(definition)]).at(-1);
  if (!found) throw new Error(`No migration defines the constraint ${constraint}`);
  return found[1]!.split(",").map((value) => value.trim().replace(/^'|'$/g, ""));
}

describe("the migrations and the domain agree on every text vocabulary", () => {
  const vocabularies: Record<string, Record<string, string>> = {
    motorcycle_papers_kind_known: PaperKind,
    driver_papers_kind_known: DriverPaperKind,
    tasks_recurrence_known: TaskRecurrence,
    tasks_status_known: TaskStatus,
    log_entries_kind_known: LogEntryKind,
    audit_events_action_known: AuditAction,
    motorcycle_stand_downs_reason_known: StandDownReason,
    working_weeks_monday_known: DayKind,
    working_weeks_tuesday_known: DayKind,
    working_weeks_wednesday_known: DayKind,
    working_weeks_thursday_known: DayKind,
    working_weeks_friday_known: DayKind,
    working_weeks_saturday_known: DayKind,
    working_weeks_sunday_known: DayKind,
    subscription_payments_status_known: PaymentStatus,
    subscription_payments_method_known: PaymentMethod,
    subscription_payments_plan_known: SubscriptionPlan,
  };
  for (const [constraint, subject] of Object.entries(vocabularies)) {
    it(`${constraint} allows exactly the domain's members`, () => {
      expect(checkedVocabulary(constraint).sort()).toEqual(Object.values(subject).sort());
    });
  }
});

/**
 * PostgreSQL refuses a value added to an enum until the transaction that added
 * it has committed (55P04, "unsafe use of new value"), and a migration is
 * applied as one transaction. A CHECK naming the value beside its `ALTER TYPE`
 * therefore stops `prisma migrate deploy` on every database that has not
 * applied the migration yet — a new one, CI's, production — while the database
 * the migration was written against, which took the two steps apart, goes on
 * passing every suite. So a migration that adds a value does nothing else:
 * what names the value is the next migration's.
 */
describe("a value added to an enum is alone in its migration", () => {
  const ADDS_A_VALUE = /^ALTER TYPE "\w+" ADD VALUE\b/;

  /** The statements of a migration, comments left out. */
  const statements = (sql: string) =>
    sql
      .replace(/^\s*--.*$/gm, "")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");

  it("finds the migration that adds one, so the rule below is not vacuous", () => {
    const adding = MIGRATION_NAMES.filter((_, at) =>
      statements(MIGRATION_SQL[at]!).some((statement) => ADDS_A_VALUE.test(statement)),
    );
    expect(adding).toContain("20261003180000_a_cash_loan_arrives_and_is_owed_back");
  });

  it("leaves everything that names the value to a later migration", () => {
    const mixed = MIGRATION_NAMES.filter((_, at) => {
      const all = statements(MIGRATION_SQL[at]!);
      return (
        all.some((statement) => ADDS_A_VALUE.test(statement)) &&
        all.some((statement) => !ADDS_A_VALUE.test(statement))
      );
    });
    expect(mixed).toEqual([]);
  });
});

/**
 * A free-text remark has one name per kind of record: `note` on a document of
 * the books — a revenue, a payout, a closing, a ledger line — and `notes` on
 * the master data the fleet keeps up to date in place. Four spellings of one
 * idea is how a form came to post `notes` to a writer that read `note`.
 */
describe("a remark is `note` on a document and `notes` on master data", () => {
  /** The records updated in place, as `fleet/master-data.ts` names their tables. */
  const MASTER_DATA = [
    "Motorcycle",
    "MotorcyclePaper",
    "DriverPaper",
    "MotorcycleStandDown",
    "Driver",
    "DriverSuspension",
    "Assignment",
    "Task",
    "LogEntry",
  ];
  const models = [...SCHEMA.matchAll(/^model\s+(\w+)\s*\{([^}]*)\}/gm)].map((match) => ({
    name: match[1]!,
    fields: [...match[2]!.matchAll(/^\s+(\w+)\s+\S/gm)].map((field) => field[1]!),
  }));

  it("names every master-data model the schema still declares", () => {
    const declared = new Set(models.map((model) => model.name));
    expect(MASTER_DATA.filter((name) => !declared.has(name))).toEqual([]);
  });

  it("writes `notes` only on master data, and `note` only on a document", () => {
    const misnamed = models.flatMap(({ name, fields }) => {
      const master = MASTER_DATA.includes(name);
      return fields
        .filter((field) => (master ? field === "note" : field === "notes"))
        .map((field) => `${name}.${field}`);
    });
    expect(misnamed).toEqual([]);
  });

  it("has no other name for a remark", () => {
    const synonyms = models.flatMap(({ name, fields }) =>
      fields
        .filter((field) => /^(remarks?|comments?|memo|annotation)$/.test(field))
        .map((field) => `${name}.${field}`),
    );
    expect(synonyms).toEqual([]);
  });
});

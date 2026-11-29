import type { Prisma } from "@mtm/database";
import { type NotFoundSubject, notFound } from "@mtm/domain/errors";

/**
 * The records a write names must exist, before anything is written.
 *
 * Checked here rather than left to the foreign key: the database's refusal
 * reaches a form as a conflict with "an existing record", and the device on
 * the ground as a 500 it reads as "try again later" — for ever. The truth is
 * that the write named a motorcycle, a driver or a document the books do not
 * have, and the refusal says which, as the catalogue names it.
 *
 * One table of lookups for every column a task, a note or an attachment can
 * name: a kind of reference with no lookup here is a compile error, not a
 * foreign key failing at the insert.
 */

type ReferenceColumn =
  "motorcycleId" | "driverId" | "expenseId" | "revenueId" | "contributionId" | "logEntryId";

/** The records a write names, by column; an unset column names nothing. */
export type References = { readonly [Column in ReferenceColumn]?: string | null | undefined };

type Client = Prisma.TransactionClient;

const LOOKUPS = {
  motorcycleId: ["motorcycle.one", (client, id) => client.motorcycle.count({ where: { id } })],
  driverId: ["driver.one", (client, id) => client.driver.count({ where: { id } })],
  expenseId: ["expense.one", (client, id) => client.expense.count({ where: { id } })],
  revenueId: ["ledgerKind.REVENUE", (client, id) => client.revenue.count({ where: { id } })],
  contributionId: [
    "contribution.one",
    (client, id) => client.contribution.count({ where: { id } }),
  ],
  logEntryId: ["logbook.one", (client, id) => client.logEntry.count({ where: { id } })],
} as const satisfies Record<
  ReferenceColumn,
  readonly [NotFoundSubject, (client: Client, id: string) => Promise<number>]
>;

/** The first record named that does not exist, as the catalogue names it, or null. */
export async function missingRecord(
  client: Client,
  references: References,
): Promise<NotFoundSubject | null> {
  for (const [column, [what, count]] of Object.entries(LOOKUPS)) {
    const id = references[column as ReferenceColumn];
    if (id && (await count(client, id)) === 0) return what;
  }
  return null;
}

/** Refuses a write that names a record the books do not have. */
export async function assertRecordsExist(client: Client, references: References): Promise<void> {
  const missing = await missingRecord(client, references);
  if (missing) throw notFound(missing);
}

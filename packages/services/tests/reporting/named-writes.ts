import { type PrismaClient, prisma } from "@mtm/database";
import type { Account } from "@mtm/domain";
import { clockAt, restoreClock } from "../support/clock";

/**
 * Writing through the services with the identifiers a fixture chooses, at the
 * instants it chooses.
 *
 * A fixture compared byte for byte with a file kept beside its test cannot
 * take the identifiers the services mint: they are new on every run. Inside
 * `namingRows`, each write is made by `at`, which freezes the clock at the
 * write's instant and gives the money documents and ledger lines it creates
 * the identifiers named for them.
 */

/** The money documents a write may create, as Prisma names their models. */
const DOCUMENTS = new Set([
  "Revenue",
  "Expense",
  "Contribution",
  "Debt",
  "Repayment",
  "MotorcycleSale",
  "Payout",
]);

/** The identifiers the next write is to give its document and its lines, by account. */
interface Names {
  document?: string | undefined;
  lines: Partial<Record<Account, string>>;
}

let names: Names | null = null;

/** A row about to be written, with the identifier the fixture names for it. */
function named(model: string, row: Record<string, unknown>): Record<string, unknown> {
  if (!names || row.id !== undefined) return row;
  if (model === "LedgerEntry") {
    const account = row.account as Account;
    const id = names.lines[account];
    if (!id) throw new Error(`The fixture names no ${account} line for this write`);
    delete names.lines[account];
    return { ...row, id };
  }
  if (!DOCUMENTS.has(model)) return row;
  if (!names.document) throw new Error(`The fixture names no ${model} for this write`);
  const id = names.document;
  names.document = undefined;
  return { ...row, id };
}

/**
 * Runs the seed with the shared client replaced by one that gives each money
 * document and each ledger line the identifier the fixture names for it.
 *
 * The services mint their identifiers, and a minted one is new on every run.
 * The shared client is the one the services reach through `prisma`, kept on
 * the global object (`packages/database/src/client.ts`); for the length of the
 * seed it is the same client with the identifiers filled in, and nothing else
 * about a write changes.
 */
export async function namingRows(seed: () => Promise<void>): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
  const holder = globalThis as unknown as { prismaClient?: PrismaClient };
  const shared = holder.prismaClient;
  if (!shared) throw new Error("The shared database client was not created");
  holder.prismaClient = shared.$extends({
    query: {
      $allModels: {
        async create({ model, args, query }) {
          const data = named(model, args.data as Record<string, unknown>);
          return query({ ...args, data } as typeof args);
        },
        async createMany({ model, args, query }) {
          const rows = (Array.isArray(args.data) ? args.data : [args.data]) as Record<
            string,
            unknown
          >[];
          const data = rows.map((row) => named(model, row));
          return query({ ...args, data } as typeof args);
        },
      },
    },
  }) as unknown as PrismaClient;
  names = { lines: {} };
  try {
    await seed();
  } finally {
    names = null;
    holder.prismaClient = shared;
  }
}

/**
 * One write, made at `instant` with the clock frozen there, giving the rows it
 * creates the names given — and nothing else: a document or a line the write
 * creates without a name here fails the seed, and so does a name it leaves
 * unused.
 */
export async function at<Result>(
  instant: string,
  given: { document?: string; lines?: Partial<Record<Account, string>> },
  write: () => Promise<Result>,
): Promise<Result> {
  // Only `Date`: the database driver's timers must keep running for real.
  clockAt(new Date(instant), { frozen: true });
  names = { document: given.document, lines: { ...given.lines } };
  try {
    const result = await write();
    if (names.document || Object.keys(names.lines).length > 0) {
      throw new Error(`A write at ${instant} left rows it was named for unwritten`);
    }
    return result;
  } finally {
    names = { lines: {} };
    restoreClock();
  }
}

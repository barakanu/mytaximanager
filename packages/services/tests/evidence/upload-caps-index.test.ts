import { describe, expect, it } from "vitest";
import { Prisma } from "@mtm/database";
import { db } from "../support/helpers";

/**
 * The counts `requestUpload` makes before it signs a ticket are served by an
 * index.
 *
 * The tables are small in a test, so the planner would scan them whatever
 * indexes exist; with sequential scans switched off for the transaction, the
 * plan names the index a larger table would use — or shows that none fits.
 */

const ACCOUNT = "00000000-0000-7000-8000-00000000abcd";
const DAY_AGO = "2026-09-25T10:00:00Z";

async function planOf(query: string): Promise<string> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
    const rows = await tx.$queryRaw<{ "QUERY PLAN": string }[]>(
      Prisma.sql`EXPLAIN ${Prisma.raw(query)}`,
    );
    return rows.map((row) => row["QUERY PLAN"]).join("\n");
  });
}

describe("the upload caps", () => {
  it.each([
    [
      "an account's tickets of the last day",
      `SELECT count(*) FROM upload_tickets WHERE "createdById" = '${ACCOUNT}' AND "createdAt" > '${DAY_AGO}'`,
      "upload_tickets_createdById_createdAt_idx",
    ],
    [
      "an account's outstanding tickets",
      `SELECT count(*) FROM upload_tickets WHERE "createdById" = '${ACCOUNT}' AND "expiresAt" > '${DAY_AGO}'`,
      "upload_tickets_",
    ],
    [
      "what an account attached in the last day",
      `SELECT count(*) FROM attachments WHERE "uploadedById" = '${ACCOUNT}' AND "createdAt" > '${DAY_AGO}'`,
      "attachments_uploadedById_createdAt_idx",
    ],
  ])("count %s through an index", async (_label, query, index) => {
    const plan = await planOf(query);
    expect(plan).toContain(index);
    expect(plan).not.toContain("Seq Scan");
  });
});

describe("motorcycle papers", () => {
  it("carry no index on their expiry, which no query reads by", async () => {
    const indexes = await db.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE tablename = 'motorcycle_papers'
    `;
    expect(indexes.length).toBeGreaterThan(0);
    expect(indexes.some((index) => index.indexdef.includes('"expiresOn"'))).toBe(false);
  });
});

import { withOwnerClient } from "./pool";

/**
 * Who runs the platform: the people the operator's console opens to.
 *
 * The application reads `platform_operators` and never writes it, so naming an
 * operator takes the schema owner's credential — the same proof the
 * break-glass reset asks for: whoever holds it could already do anything.
 */

export class PlatformOperatorRefused extends Error {
  override readonly name = "PlatformOperatorRefused";
}

interface PlatformOperatorRow {
  readonly userId: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly createdAt: Date;
}

/** Names the account `identifier` (username or address) a platform operator. */
export async function grantPlatformOperatorAsOwner(
  connectionString: string,
  identifier: string,
): Promise<{ readonly userId: string; readonly alreadyOperator: boolean }> {
  return withOwnerClient(connectionString, async (client) => {
    const needle = identifier.trim().toLowerCase();
    const found = await client.query<{ id: string; isActive: boolean; erasedAt: Date | null }>(
      `SELECT id::text AS id, "isActive", "erasedAt"
         FROM users
        WHERE username = $1 OR lower(email) = $1`,
      [needle],
    );
    const user = found.rows[0];
    if (!user) throw new PlatformOperatorRefused(`No account is known as ${identifier}`);
    if (user.erasedAt !== null || !user.isActive) {
      throw new PlatformOperatorRefused(`${identifier} is not an active account`);
    }
    const inserted = await client.query(
      `INSERT INTO platform_operators ("userId") VALUES ($1::uuid)
       ON CONFLICT ("userId") DO NOTHING`,
      [user.id],
    );
    return { userId: user.id, alreadyOperator: inserted.rowCount === 0 };
  });
}

/** Takes the console away from `identifier`. True when it held it. */
export async function revokePlatformOperatorAsOwner(
  connectionString: string,
  identifier: string,
): Promise<boolean> {
  return withOwnerClient(connectionString, async (client) => {
    const removed = await client.query(
      `DELETE FROM platform_operators p
        USING users u
        WHERE u.id = p."userId" AND (u.username = $1 OR lower(u.email) = $1)`,
      [identifier.trim().toLowerCase()],
    );
    return (removed.rowCount ?? 0) > 0;
  });
}

/** Every platform operator, oldest first. */
export async function listPlatformOperatorsAsOwner(
  connectionString: string,
): Promise<PlatformOperatorRow[]> {
  return withOwnerClient(connectionString, async (client) => {
    const result = await client.query<PlatformOperatorRow>(
      `SELECT p."userId"::text AS "userId", u.name, u.username, u.email, p."createdAt"
         FROM platform_operators p
         JOIN users u ON u.id = p."userId"
        ORDER BY p."createdAt" ASC`,
    );
    return result.rows;
  });
}

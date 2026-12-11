/**
 * Opens the fleet's first manager account on an empty production database.
 *
 * The migration creates the locales and the migrate image writes the operating
 * terms; neither creates a person. A
 * fresh `docker compose up` therefore has nobody who can sign in, and the
 * Settings screen that opens accounts is behind a session. This is the way
 * in: whoever operates the deployment runs it once, as the schema owner,
 * with a temporary password the manager must replace at first sign-in.
 *
 * It refuses when any non-erased account already exists — including a leftover
 * seed — so a second run cannot silently add another manager beside one that
 * is already locked out. Use the break-glass reset for that case.
 */

import { emailSchema, usernameSchema } from "@mtm/domain/validation";
import {
  generateTemporaryPassword,
  hashSecret,
  temporaryPasswordExpiry,
} from "@mtm/platform/security";
import { LEGACY_FLEET_ID } from "../fleets";
import { withOwnerClient } from "./pool";
import { uuidv7 } from "./uuidv7";

export interface BootstrapManagerInput {
  readonly name: string;
  readonly username?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly locale?: string | undefined;
}

export interface BootstrapManagerResult {
  readonly userId: string;
  /** Printed once by the script. Only its digest is stored. */
  readonly temporaryPassword: string;
}

export class BootstrapManagerRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapManagerRefused";
  }
}

/**
 * What the account's fields must be, asked of the rules that already exist.
 *
 * A handle and an address are what the sign-in form accepts — one definition,
 * in `@mtm/domain/validation`, rather than a second pair of regexes here that
 * drift from it. The locale is held to the `locales` table below. Which
 * language the manager reads is not this script's to decide, and the schema
 * no longer decides it either: a missing one is taken only when the database
 * ships a single language, and refused otherwise.
 */
function assertInput(input: BootstrapManagerInput): {
  name: string;
  username: string | null;
  email: string | null;
  locale: string | null;
} {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) {
    throw new BootstrapManagerRefused("A display name between 1 and 80 characters is required");
  }

  const username = parsed(usernameSchema, input.username, () => {
    throw new BootstrapManagerRefused(
      "Username must be 2–40 characters of a–z, 0–9, and . _ - (not at the ends)",
    );
  });
  const email = parsed(emailSchema, input.email, () => {
    throw new BootstrapManagerRefused("That does not look like an email address");
  });
  if (!username && !email) {
    throw new BootstrapManagerRefused("A username or an email address is required");
  }

  const locale = input.locale ? input.locale.trim().toLowerCase() : null;
  return { name, username, email, locale };
}

/** A value the schema accepts, or `null` when there was none to check. */
function parsed(
  schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } },
  value: string | null | undefined,
  refuse: () => never,
): string | null {
  if (!value) return null;
  const result = schema.safeParse(value);
  if (!result.success || typeof result.data !== "string") refuse();
  return result.data as string;
}

export async function bootstrapFirstManager(
  connectionString: string,
  input: BootstrapManagerInput,
): Promise<BootstrapManagerResult> {
  const parsed = assertInput(input);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);

  return withOwnerClient(connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      // Empty table: FOR UPDATE on zero rows serializes nothing. An advisory
      // lock is the one lock two concurrent bootstraps both take.
      await client.query(`SELECT pg_advisory_xact_lock(87201401)`);
      const existing = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM users WHERE "erasedAt" IS NULL`,
      );
      if (Number(existing.rows[0]?.count ?? 0) > 0) {
        throw new BootstrapManagerRefused(
          "An account already exists. Use the break-glass reset for a locked-out manager, " +
            "or open further accounts from Settings.",
        );
      }

      // The locale must be one the application ships; the baseline migration
      // writes that list, and the column's foreign key holds it. Unnamed, it
      // is the only one installed, or nothing: with several, choosing would be
      // guessing which language the fleet's manager reads.
      const shipped = (
        await client.query<{ code: string }>(`SELECT code FROM locales ORDER BY code`)
      ).rows.map((row) => row.code);
      const locale = parsed.locale ?? (shipped.length === 1 ? shipped[0]! : null);
      if (locale === null) {
        throw new BootstrapManagerRefused(
          `Name the manager's language with --locale; this database ships ${shipped.join(", ")}`,
        );
      }
      if (!shipped.includes(locale)) {
        throw new BootstrapManagerRefused(
          `Locale "${locale}" is not installed; this database ships ${shipped.join(", ")}`,
        );
      }

      const id = uuidv7();
      // `createdAt` / `updatedAt` are left out: the timestamps are the
      // database's (`maintain_row_timestamps`).
      await client.query(
        `INSERT INTO users (
           id, name, username, email, "passwordHash",
           "isActive", "mustChangePassword", "temporaryPasswordExpiresAt", locale
         ) VALUES (
           $1, $2, $3, $4, $5,
           true, true, $6, $7
         )`,
        [
          id,
          parsed.name,
          parsed.username,
          parsed.email,
          passwordHash,
          temporaryPasswordExpiry(),
          locale,
        ],
      );

      await client.query(
        `INSERT INTO memberships ("id", "fleetId", "userId", role, "isActive")
         VALUES ($1, $2, $3, 'MANAGER', true)`,
        [uuidv7(), LEGACY_FLEET_ID, id],
      );

      await client.query(
        `INSERT INTO audit_events (id, "occurredAt", "actorId", action, "entityType", "entityId", before, after)
         VALUES ($1, now(), NULL, 'CREATE', 'User', $2, NULL, $3::jsonb)`,
        [
          uuidv7(),
          id,
          JSON.stringify({
            role: "MANAGER",
            locale,
            isActive: true,
            mustChangePassword: true,
            method: "bootstrap",
          }),
        ],
      );

      await client.query("COMMIT");
      return { userId: id, temporaryPassword };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}

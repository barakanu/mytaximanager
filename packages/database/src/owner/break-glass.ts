import {
  accountThrottleIdentity,
  generateTemporaryPassword,
  hashSecret,
  hashSignInIdentity,
  sourceKeyPrefix,
  temporaryPasswordExpiry,
} from "@mtm/platform/security";
import { withOwnerClient } from "./pool";
import { uuidv7 } from "./uuidv7";

/**
 * A temporary password for an account nobody signed in can reset.
 *
 * The manager screen resets anyone except the manager doing it. A fleet with a
 * single manager who has forgotten their password has nobody to ask, and the
 * only way back used to be erasing the account. This is the way back: run by
 * whoever operates the deployment, with the schema owner's connection — the
 * credential that already proves they could do anything to this database.
 *
 * It does exactly what a manager's reset does, in SQL, so it needs neither the
 * application nor the generated client: the one-shot migrate image can run it.
 * The password is hashed before the transaction opens, the account is flagged
 * so its next sign-in reaches the change-password screen and nothing else, and
 * sessions, trusted devices, the unlock code and every passkey go with the old
 * password. The reset is written to the audit trail with no actor, and
 * `"break-glass"` as its method, so the trail says it did not come from inside
 * the application.
 */

export interface BreakGlassReset {
  readonly userId: string;
  /** Printed once by the script. Only its digest is stored. */
  readonly temporaryPassword: string;
  /** False when the account had been deactivated; the reset does not reactivate it. */
  readonly isActive: boolean;
}

export class BreakGlassRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BreakGlassRefused";
  }
}

export async function resetPasswordAsOwner(
  connectionString: string,
  identifier: string,
): Promise<BreakGlassReset> {
  // Matched the way sign-in matches: one identifier, handle or address, and
  // case never distinguishes two people.
  const typed = identifier.trim().toLowerCase();
  if (typed === "") throw new BreakGlassRefused("An account identifier is required");

  const temporaryPassword = generateTemporaryPassword();
  // Before BEGIN: a deliberately slow derivation has no business holding row
  // locks while it runs.
  const passwordHash = await hashSecret(temporaryPassword);

  return withOwnerClient(connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      const found = await client.query<{
        id: string;
        username: string | null;
        email: string | null;
        isActive: boolean;
        erasedAt: Date | null;
        hadPin: boolean;
        mustChangePassword: boolean;
      }>(
        `SELECT id, username, email, "isActive", "erasedAt",
                "pinHash" IS NOT NULL AS "hadPin", "mustChangePassword"
         FROM users
         WHERE lower(username) = $1 OR lower(email) = $1
         FOR UPDATE`,
        [typed],
      );
      // Identifiers are stored lowercase and unique whatever the case, so two
      // rows mean something stored by hand around those guarantees. Resetting
      // whichever came first would hand a password to the wrong person.
      if (found.rows.length > 1) {
        throw new BreakGlassRefused(
          "More than one account matches that identifier; reset by the other one, or fix the rows",
        );
      }
      const account = found.rows[0];
      if (!account) throw new BreakGlassRefused("No account has that username or email address");
      if (account.erasedAt) {
        throw new BreakGlassRefused(
          "That account's personal data was erased; open a new account instead",
        );
      }

      await client.query(
        `UPDATE users
         SET "passwordHash" = $1, "pinHash" = NULL, "mustChangePassword" = true,
             "temporaryPasswordExpiresAt" = $3
         WHERE id = $2`,
        [passwordHash, account.id, temporaryPasswordExpiry()],
      );
      const sessions = await client.query(`DELETE FROM sessions WHERE "userId" = $1`, [account.id]);
      const devices = await client.query(`DELETE FROM trusted_devices WHERE "userId" = $1`, [
        account.id,
      ]);
      const subscriptions = await client.query(
        `DELETE FROM push_subscriptions WHERE "userId" = $1`,
        [account.id],
      );
      await client.query(`DELETE FROM webauthn_challenges WHERE "userId" = $1`, [account.id]);
      await client.query(`DELETE FROM mfa_pending WHERE "userId" = $1`, [account.id]);
      const passkeys = await client.query(`DELETE FROM webauthn_credentials WHERE "userId" = $1`, [
        account.id,
      ]);
      const passkeysRemoved = passkeys.rowCount ?? 0;
      if (passkeysRemoved > 0) {
        await client.query(
          `INSERT INTO audit_events (id, "occurredAt", "actorId", action, "entityType", "entityId", before, after)
           VALUES ($1, now(), NULL, 'WEBAUTHN_REMOVED', 'User', $2, NULL, $3::jsonb)`,
          [
            uuidv7(),
            account.id,
            JSON.stringify({ count: passkeysRemoved, reason: "password-reset" }),
          ],
        );
      }
      const totp = await client.query(`DELETE FROM totp_credentials WHERE "userId" = $1`, [
        account.id,
      ]);
      const totpRemoved = totp.rowCount ?? 0;
      if (totpRemoved > 0) {
        await client.query(
          `INSERT INTO audit_events (id, "occurredAt", "actorId", action, "entityType", "entityId", before, after)
           VALUES ($1, now(), NULL, 'TOTP_REMOVED', 'User', $2, NULL, $3::jsonb)`,
          [uuidv7(), account.id, JSON.stringify({ count: totpRemoved, reason: "password-reset" })],
        );
      }

      await client.query(
        `INSERT INTO audit_events (id, "occurredAt", "actorId", action, "entityType", "entityId", before, after)
         VALUES ($1, now(), NULL, 'PASSWORD_RESET', 'User', $2, $3::jsonb, $4::jsonb)`,
        [
          uuidv7(),
          account.id,
          JSON.stringify({
            hadPin: account.hadPin,
            mustChangePassword: account.mustChangePassword,
          }),
          JSON.stringify({
            hadPin: false,
            mustChangePassword: true,
            sessionsClosed: sessions.rowCount ?? 0,
            devicesForgotten: devices.rowCount ?? 0,
            pushSubscriptionsRemoved: subscriptions.rowCount ?? 0,
            passkeysRemoved,
            totpRemoved,
            method: "break-glass",
          }),
        ],
      );

      // A locked-out manager has usually spent the sign-in window already. It
      // is the account's; the identifiers' own are cleared too, for windows
      // opened before sign-in keyed on the account.
      // The account's windows from each address go with it (`hashSignInSource`).
      const windows = [accountThrottleIdentity(account.id), account.username, account.email]
        .filter((value): value is string => Boolean(value))
        .map((value) => hashSignInIdentity(value));
      await client.query(
        `DELETE FROM sign_in_attempts
         WHERE "identityHash" = ANY($1) OR starts_with("identityHash", $2)`,
        [windows, sourceKeyPrefix(accountThrottleIdentity(account.id))],
      );

      await client.query("COMMIT");
      return { userId: account.id, temporaryPassword, isActive: account.isActive };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}

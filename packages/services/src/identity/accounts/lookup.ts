import { enterActor, isUniqueViolation, type Prisma, prisma } from "@mtm/database";
import { CAPITAL_PARTNER_ROLES, FLEET_MANAGER_ROLES, type Role } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { temporaryPasswordHasExpired } from "@mtm/platform/security";
import type { Actor } from "../../shared/actor";
import { assertActiveManager } from "../authorization";
import { mfaFactorFlags } from "../mfa-flags";

/**
 * How an account is found, and held while a write decides about it.
 *
 * Every other file under `accounts/` reads the row through here: the form an
 * identifier is matched in, the lock a deciding read is taken under, and the
 * lists the settings and capital screens show.
 */

interface AccountForSignIn {
  readonly id: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly passwordHash: string;
  readonly isActive: boolean;
  readonly locale: string;
  readonly mustChangePassword: boolean;
  readonly temporaryPasswordExpiresAt: Date | null;
  readonly role: Role;
}

/**
 * The form an identifier is stored and matched in.
 *
 * Lowercase and trimmed: case never distinguishes two people, and the database
 * refuses an identifier stored any other way (`users_email_lowercase`,
 * `users_username_lowercase`).
 */
function normalizeIdentifier(identifier: string): string {
  return identifier.trim().toLowerCase();
}

/** A username and/or email, both normalised, or a refusal when neither is given. */
export function normalisedIdentifiers(input: {
  readonly username?: string | null | undefined;
  readonly email?: string | null | undefined;
}): { username: string | null; email: string | null } {
  const username = input.username ? normalizeIdentifier(input.username) : null;
  const email = input.email ? normalizeIdentifier(input.email) : null;
  if (!username && !email) {
    throw invalidInput(
      "validation.identifierRequired",
      "An account needs a username or an email address",
    );
  }
  return { username, email };
}

/** Turns a unique-index collision on username or email into a catalogue conflict. */
export function rethrowIdentifierConflict(error: unknown): never {
  if (isUniqueViolation(error, "username")) {
    throw conflict("settings.usernameTaken", "That username is already in use");
  }
  if (isUniqueViolation(error, "email")) {
    throw conflict("settings.emailTaken", "That email address is already in use");
  }
  throw error;
}

/**
 * Holds an account's row for the rest of the transaction, before the read
 * that decides what the transaction writes: two acts on one account — a
 * deactivation and a reset, an erasure and a reactivation — then run one after
 * the other, each seeing what the other did. `FOR NO KEY UPDATE`, like every
 * row lock of the services (`shared/locks.ts`): what the account's owner
 * writes meanwhile — a ledger line, an audit event naming them — takes a key
 * share on the row and must not wait for it.
 */
export async function lockAccount(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
}

/**
 * How many memberships this person holds outside `fleetId`.
 *
 * Another fleet's rows are hidden by row-level security unless the actor is
 * that person, so the count reads as them and then puts the caller's actor
 * back. A fleet may rewrite a name, a sign-in or a password only when this
 * is zero: the person is not shared.
 */
async function membershipsOutsideFleet(
  tx: Prisma.TransactionClient,
  userId: string,
  fleetId: string,
  actorId: string,
): Promise<number> {
  await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
  try {
    return await tx.membership.count({
      where: { userId, fleetId: { not: fleetId } },
    });
  } finally {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${actorId}, true)`;
  }
}

/**
 * Refuses when this person also sits outside `fleetId`.
 *
 * The sign-in, the password and the erasure of personal data belong to the
 * person. A role change on this fleet does not call this.
 */
export async function refuseSharedPerson(
  tx: Prisma.TransactionClient,
  userId: string,
  fleetId: string,
  actorId: string,
  kind: "identity" | "erasure",
): Promise<void> {
  if ((await membershipsOutsideFleet(tx, userId, fleetId, actorId)) === 0) return;
  if (kind === "erasure") {
    throw conflict(
      "settings.eraseShared",
      "That person also sits in another fleet; their personal data is not erased from here",
    );
  }
  throw conflict(
    "settings.identityShared",
    "That person also sits in another fleet; only they change their name and sign-in",
  );
}

/**
 * Holds every active fleet manager's row, in one order, and says how many
 * there are.
 *
 * Taken first by the acts that could leave the fleet without a manager —
 * withdrawing one, or taking the role off one — so two managers doing it to
 * each other at once run one after the other, the second counting what the
 * first left, instead of both counting two, or deadlocking over each other's
 * row.
 */
export async function lockFleetManagers(
  tx: Prisma.TransactionClient,
  fleetId: string,
): Promise<number> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM users u
    INNER JOIN memberships m ON m."userId" = u.id
    WHERE m."fleetId" = ${fleetId}::uuid
      AND m.role::text = ANY(${[...FLEET_MANAGER_ROLES]}::text[])
      AND m."isActive" = true
      AND u."isActive" = true
    ORDER BY u.id
    FOR NO KEY UPDATE OF u
  `;
  return rows.length;
}

/** The refusal for an act on an account whose personal data is gone. */
export const accountErased = () =>
  conflict(
    "settings.accountErased",
    "Personal data was erased; open a new account instead of restoring this one",
  );

/**
 * Finds an account by whichever identifier was typed.
 *
 * A handle and an address are both unique, and neither can be mistaken for the
 * other, so one query over both columns is unambiguous. The caller is never
 * told which one matched: that would turn the form into a way of discovering
 * whether a given address holds an account.
 *
 * `users` stays without fleet row-level security. Sign-in has to find the row
 * before any actor exists, and what it reads is an Argon2id digest, not a
 * second-factor secret. Those secrets live on their own tables, visible only
 * to the holder. Which fleets a person sits in is `memberships`, already under
 * RLS — this lookup's role is filled in again once a session stamps the actor.
 */
export async function findAccountForSignIn(identifier: string): Promise<AccountForSignIn | null> {
  const typed = normalizeIdentifier(identifier);
  return prisma.user
    .findFirst({
      where: { OR: [{ username: typed }, { email: typed }] },
      select: {
        id: true,
        username: true,
        email: true,
        passwordHash: true,
        isActive: true,
        locale: true,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: true,
        memberships: {
          where: { isActive: true },
          select: { role: true, fleetId: true },
          orderBy: { createdAt: "asc" },
          take: 1,
        },
      },
    })
    .then((account) =>
      account
        ? {
            id: account.id,
            username: account.username,
            email: account.email,
            passwordHash: account.passwordHash,
            isActive: account.isActive,
            locale: account.locale,
            mustChangePassword: account.mustChangePassword,
            temporaryPasswordExpiresAt: account.temporaryPasswordExpiresAt,
            role: account.memberships[0]?.role ?? "PARTNER",
          }
        : null,
    );
}

/** Who may be named on a contribution or a payout: the active capital partners. */
export async function listPartners(actor: Actor): Promise<{ id: string; name: string }[]> {
  return prisma.user.findMany({
    where: {
      isActive: true,
      memberships: {
        some: {
          fleetId: actor.fleetId,
          isActive: true,
          role: { in: [...CAPITAL_PARTNER_ROLES] },
        },
      },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export interface ManagedAccount {
  readonly id: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly role: Role;
  readonly isActive: boolean;
  readonly erasedAt: Date | null;
  readonly mustChangePassword: boolean;
  /** When the outstanding temporary password stops working; null when there is none. */
  readonly temporaryPasswordExpiresAt: Date | null;
  /** Also sits in another fleet: this fleet does not rewrite their sign-in. */
  readonly sharedWithAnotherFleet: boolean;
  /** Holds a passkey. The credential itself stays off this list. */
  readonly hasPasskey: boolean;
  /** Holds a verified TOTP. The secret itself stays off this list. */
  readonly hasTotp: boolean;
}

function managedAccountSelection(fleetId: string) {
  return {
    id: true,
    name: true,
    username: true,
    email: true,
    memberships: {
      where: { fleetId },
      select: { role: true, isActive: true },
      take: 1,
    },
    isActive: true,
    erasedAt: true,
    mustChangePassword: true,
    temporaryPasswordExpiresAt: true,
  } satisfies Prisma.UserSelect;
}

/**
 * Whether an account's temporary password ran out, unreplaced, by `now` — the
 * rule sign-in refuses on, for a screen that says so beside the account.
 * `now` is the caller's, so a list and its pages judge every row at one moment.
 */
export function temporaryPasswordExpired(
  account: Pick<ManagedAccount, "mustChangePassword" | "temporaryPasswordExpiresAt">,
  now: number,
): boolean {
  return (
    account.mustChangePassword &&
    temporaryPasswordHasExpired(account.temporaryPasswordExpiresAt, now)
  );
}

/** Every account, identifiers included: a fleet manager's list, nobody else's. */
export async function listManagedAccounts(actor: Actor): Promise<ManagedAccount[]> {
  await assertActiveManager(prisma, actor);
  // Factor flags answer only for the stamped manager (or the holder).
  enterActor(actor.id);
  const fleetId = actor.fleetId;
  const rows = await prisma.user.findMany({
    where: { memberships: { some: { fleetId } } },
    select: managedAccountSelection(fleetId),
    orderBy: [{ name: "asc" }],
  });
  const factors = await mfaFactorFlags(rows.map((row) => row.id));
  const shared = await sharedOutside(
    actor.id,
    fleetId,
    rows.map((row) => row.id),
  );
  return rows
    .map((row) => ({
      ...managedAccountOf(row, factors.get(row.id)),
      sharedWithAnotherFleet: shared.get(row.id) ?? false,
    }))
    .sort((a, b) => a.role.localeCompare(b.role));
}

/**
 * One account as the list shows it: behind the same guard, read the same
 * way, so an account's page and the list cannot judge it by two rules.
 */
export async function managedAccount(actor: Actor, id: string): Promise<ManagedAccount> {
  await assertActiveManager(prisma, actor);
  enterActor(actor.id);
  const fleetId = actor.fleetId;
  const account = await prisma.user.findUnique({
    where: { id },
    select: managedAccountSelection(fleetId),
  });
  if (!account?.memberships[0]) throw notFound("settings.account");
  const factors = await mfaFactorFlags([id]);
  const shared = await sharedOutside(actor.id, fleetId, [id]);
  return {
    ...managedAccountOf(account, factors.get(id)),
    sharedWithAnotherFleet: shared.get(id) ?? false,
  };
}

async function sharedOutside(
  actorId: string,
  fleetId: string,
  userIds: readonly string[],
): Promise<Map<string, boolean>> {
  return prisma.$transaction(async (tx) => {
    const flags = new Map<string, boolean>();
    for (const userId of userIds) {
      flags.set(userId, (await membershipsOutsideFleet(tx, userId, fleetId, actorId)) > 0);
    }
    return flags;
  });
}

function managedAccountOf(
  row: Prisma.UserGetPayload<{ select: ReturnType<typeof managedAccountSelection> }>,
  factors: { readonly passkey: boolean; readonly totp: boolean } | undefined,
): Omit<ManagedAccount, "sharedWithAnotherFleet"> {
  const membership = row.memberships[0];
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email,
    role: membership?.role ?? "PARTNER",
    isActive: row.isActive && (membership?.isActive ?? false),
    erasedAt: row.erasedAt,
    mustChangePassword: row.mustChangePassword,
    temporaryPasswordExpiresAt: row.temporaryPasswordExpiresAt,
    hasPasskey: factors?.passkey ?? false,
    hasTotp: factors?.totp ?? false,
  };
}

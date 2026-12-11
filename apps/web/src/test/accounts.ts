import { LEGACY_FLEET_ID, type Role } from "@mtm/domain";
import type { SignedInUser } from "@/lib/session";

/**
 * The accounts a web test signs in as, one per role, built from the real
 * session type rather than a literal cast into it: a field the session gains
 * is a field every fixture has to say something about.
 *
 * Placeholder identities only, as everywhere in the repository.
 */

const ACCOUNTS: Readonly<Record<Role, Pick<SignedInUser, "id" | "username" | "name">>> = {
  MANAGER: {
    id: "11111111-1111-4111-8111-111111111111",
    username: "lovelace",
    name: "Ada Lovelace",
  },
  PARTNER: { id: "22222222-2222-4222-8222-222222222222", username: "curie", name: "Marie Curie" },
  MANAGER_PARTNER: {
    id: "33333333-3333-4333-8333-333333333333",
    username: "hopper",
    name: "Grace Hopper",
  },
};

/** The account of this role, signed in on a session of its own. */
export function signedIn(role: Role, overrides: Partial<SignedInUser> = {}): SignedInUser {
  return {
    ...ACCOUNTS[role],
    sessionId: "44444444-4444-4444-8444-444444444444",
    email: null,
    emailVerifiedAt: null,
    fleetId: LEGACY_FLEET_ID,
    role,
    locale: "fr",
    hasPin: false,
    hasPasskey: false,
    hasTotp: false,
    mustChangePassword: false,
    hasTemporaryPassword: false,
    mustEnrollMfa: false,
    reauthenticatedAt: null,
    ...overrides,
  };
}

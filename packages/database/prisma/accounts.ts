import { Role } from "@mtm/domain";

/**
 * The accounts a fresh installation starts with.
 *
 * Placeholder people, named after scientists so it is obvious at a glance that
 * nobody here is real. Rename them to whoever will actually use the deployment.
 *
 * Declared apart from the seed script so a test can check them without running
 * it — in particular that each identifier is one the sign-in form accepts.
 *
 * Each has a handle, because a handle is what someone types from memory on a
 * phone. The address is optional and only used for the weekly digest; an
 * account without one signs in exactly the same way.
 */
export const SEED_ACCOUNTS = [
  { username: "lovelace", email: null, name: "Ada Lovelace", role: Role.MANAGER },
  { username: "curie", email: null, name: "Marie Curie", role: Role.MANAGER_PARTNER },
  { username: "hopper", email: null, name: "Grace Hopper", role: Role.PARTNER },
  { username: "noether", email: null, name: "Emmy Noether", role: Role.PARTNER },
] as const satisfies readonly {
  username: string;
  email: string | null;
  name: string;
  role: Role;
}[];

/**
 * The placeholder who also runs the platform, so a fresh installation's
 * console (`/admin`) is one sign-in away. A deployment names its own with
 * `pnpm operator:grant`.
 */
export const SEED_PLATFORM_OPERATOR =
  "lovelace" satisfies (typeof SEED_ACCOUNTS)[number]["username"];

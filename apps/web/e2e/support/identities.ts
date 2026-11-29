/**
 * The placeholder people the suite signs in as, by the handle the seed gives
 * each of them.
 *
 * Apart from `accounts.ts`, which reads the suite's password as it is
 * imported: the Playwright configuration judges that password against these
 * handles before it settles on one, so it needs them from a module that reads
 * nothing.
 */

export const MANAGER = { identifier: "lovelace", name: "Ada Lovelace" };
export const MANAGING_PARTNER = { identifier: "curie", name: "Marie Curie" };
export const PARTNER = { identifier: "hopper", name: "Grace Hopper" };
export const SECOND_PARTNER = { identifier: "noether", name: "Emmy Noether" };

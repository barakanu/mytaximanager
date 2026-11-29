/**
 * Temporary passwords, for an account whose holder cannot sign in.
 *
 * Generated on the server, never chosen by the person resetting: a manager
 * asked to invent one reaches for the fleet's name and the year. The value is
 * read off one screen and typed into another, often on a phone, often by
 * someone reading it out. So the alphabet has no letters that look alike (no
 * `l`/`1`, no `o`/`0`), no capitals for a keyboard to get wrong, and the value
 * is grouped in fours.
 *
 * Twelve characters from 32 is 60 bits: far beyond what the sign-in throttle
 * lets anyone guess in the time before the holder replaces it.
 */

import { randomInt } from "node:crypto";
import { TEMPORARY_PASSWORD_LIFETIME_HOURS } from "@mtm/domain";

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const GROUPS = 3;
const GROUP_LENGTH = 4;

/**
 * How long a temporary password opens its account, from the rule in the
 * domain (`TEMPORARY_PASSWORD_LIFETIME_HOURS`), which the screens also name.
 * After it, the manager resets again.
 */
export const TEMPORARY_PASSWORD_LIFETIME_MS = TEMPORARY_PASSWORD_LIFETIME_HOURS * 3600 * 1000;

/** When a temporary password issued at `now` stops working. */
export function temporaryPasswordExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + TEMPORARY_PASSWORD_LIFETIME_MS);
}

/** Whether a temporary password has stopped working. */
export function temporaryPasswordHasExpired(
  expiresAt: Date | null,
  now: number = Date.now(),
): boolean {
  return expiresAt !== null && expiresAt.getTime() <= now;
}

export function generateTemporaryPassword(): string {
  const groups: string[] = [];
  for (let group = 0; group < GROUPS; group += 1) {
    let characters = "";
    for (let index = 0; index < GROUP_LENGTH; index += 1) {
      // `randomInt` is uniform over the range; indexing by a random byte modulo
      // the length would favour the first characters.
      characters += ALPHABET[randomInt(ALPHABET.length)];
    }
    groups.push(characters);
  }
  return groups.join("-");
}

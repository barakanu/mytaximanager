/**
 * Whether a password somebody chooses can be guessed.
 *
 * Length alone does not hold. The sign-in windows allow about a hundred
 * guesses per account every quarter of an hour, from as many addresses as a
 * caller can bring, and they reset. A word, a keyboard run or the holder's
 * own identifier sits inside the first slice of any list, so it is refused
 * at the moment it is chosen. A password already stored is caught at the next
 * sign-in, which is the only moment the plaintext is in hand.
 *
 * The alphabetic content has to *be* a listed word, not merely contain one:
 * a longer phrase that happens to use "secret" is a phrase. Digits and
 * separators around a listed word do not make it a different word.
 */

import { PASSWORD_MIN_LENGTH } from "./credentials";

/**
 * Words people actually type, not a dictionary.
 *
 * Compared with the password's letters, or with those letters after a leading
 * and trailing run of digits is removed, or with the password's letters and
 * digits left in place (`passw0rd`). A short fragment that appears inside
 * ordinary phrases is not here: equality is the whole test.
 */
const BLOCKLIST = new Set([
  "password",
  "passw0rd",
  "motdepasse",
  "azerty",
  "qwerty",
  "admin",
  "administrator",
  "welcome",
  "letmein",
  "bonjour",
  "bonsoir",
  "soleil",
  "football",
  "baseball",
  "iloveyou",
  "trustno1",
  "changeme",
  "monkey",
  "dragon",
  "princess",
  "sunshine",
  "shadow",
  "flower",
  "freedom",
  "starwars",
  "whatever",
  "access",
  "coucou",
  "doudou",
  "chouchou",
  "bisous",
  "amour",
  "taximanager",
  "mytaximanager",
]);

/** Rows a finger can walk. A password that is one of them, or its reverse, is. */
const WALKS = [
  "abcdefghijklmnopqrstuvwxyz",
  "azertyuiop",
  "qsdfghjklm",
  "wxcvbn",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "1234567890",
  "9876543210",
];

/** Letters, digits, and nothing that only looks like a different password. */
function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function compact(value: string): string {
  return fold(value).replace(/[^a-z0-9]/g, "");
}

/**
 * `value` without the ASCII digits at either end.
 *
 * A walk, not `/^\d+|\d+$/g`: a backtracking engine retries `\d+$` from every
 * digit of a run that does not reach the end, which is quadratic
 * (js/polynomial-redos). V8 runs it in linear time today, but that is an
 * optimisation of one engine, not a property of the pattern — and the string
 * is whatever was typed into a password field: a schema's `.max()` does not
 * stop its `.refine()` from running.
 */
function trimDigits(value: string): string {
  const isDigit = (index: number) => {
    const code = value.charCodeAt(index);
    return code >= 48 && code <= 57;
  };
  let start = 0;
  let end = value.length;
  while (start < end && isDigit(start)) start += 1;
  while (end > start && isDigit(end - 1)) end -= 1;
  return value.slice(start, end);
}

/** The password, the same without digits at either end, and its letters alone. */
function cores(value: string): readonly string[] {
  return [value, trimDigits(value), value.replace(/\d/g, "")];
}

function listed(value: string): boolean {
  return cores(value).some((core) => core.length >= 4 && BLOCKLIST.has(core));
}

/** True when `value` is a run along one walk, forwards or back, of at least six. */
function walked(value: string): boolean {
  if (value.length < 6) return false;
  return WALKS.some((walk) => {
    const reverse = [...walk].reverse().join("");
    return walk.includes(value) || reverse.includes(value);
  });
}

/** `abcabcabc`, and a single character held down. */
function repeated(value: string): boolean {
  for (let size = 1; size <= 4; size += 1) {
    if (value.length < size * 3 || value.length % size !== 0) continue;
    const chunk = value.slice(0, size);
    if (chunk.repeat(value.length / size) === value) return true;
  }
  return false;
}

/**
 * Handles and the local part of an address, whole and in pieces.
 *
 * The domain of an address is not one: "example" would refuse every password
 * that mentioned an example. A piece shorter than four characters only counts
 * when it is the password's entire letters, so a three-letter handle does not
 * turn up inside an unrelated word.
 */
function identifierCores(identifiers: readonly (string | null | undefined)[]): string[] {
  const cores: string[] = [];
  for (const raw of identifiers) {
    if (!raw) continue;
    const local = fold(raw).split("@")[0] ?? "";
    const pieces = local.split(/[^a-z0-9]+/).filter((piece) => piece.length > 0);
    const whole = pieces.join("");
    if (whole.length >= 3) cores.push(whole);
    for (const piece of pieces) {
      if (piece.length >= 4) cores.push(piece);
    }
  }
  return cores;
}

function namesIdentifier(
  value: string,
  identifiers: readonly (string | null | undefined)[],
): boolean {
  const letters = value.replace(/\d/g, "");
  return identifierCores(identifiers).some(
    (core) => letters === core || (core.length >= 4 && value.includes(core)),
  );
}

/**
 * True when `password` is one a list would try, or is built from `identifiers`.
 *
 * `identifiers` are the account's handle and address, when the caller has
 * them. Without them the word, the walk and the repetition still count; the
 * service that stores a password passes them, because the form that changes
 * a password does not carry the handle.
 */
export function passwordIsGuessable(
  password: string,
  identifiers: readonly (string | null | undefined)[] = [],
): boolean {
  const body = compact(password);
  if (password.trim().length < PASSWORD_MIN_LENGTH || body.length < PASSWORD_MIN_LENGTH) {
    return true;
  }
  const letters = body.replace(/\d/g, "");
  if (repeated(body) || walked(body) || walked(letters) || listed(body)) return true;
  return namesIdentifier(body, identifiers);
}

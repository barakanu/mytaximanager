import { z } from "zod";
import { PASSWORD_MIN_LENGTH, PIN_PATTERN } from "../credentials";
import { Role } from "../enums";
import { passwordIsGuessable } from "../passwords";
import { acknowledgement, shortText } from "./primitives";

/** Who signs in, how, and what their account says about them. */

/**
 * A password somebody chooses.
 *
 * The floor is written once: the account a manager opens and the password a
 * person changes to are held to the same length. The ceiling bounds the
 * derivation a sign-in pays for. A word, a keyboard run or a repeated
 * pattern is refused here too (`passwordIsGuessable`); the account's own
 * identifier is refused by the schema that has it, and again by the service,
 * because this string is also the password chosen on a screen that does not.
 */
export const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, "validation.passwordTooShort")
  .max(200)
  .refine((value) => !passwordIsGuessable(value), "validation.passwordGuessable");

/**
 * Sign-in takes one identifier, which may be a handle or an address.
 *
 * Not everyone running a fleet has an email address, and an account that
 * cannot be reached by post can still be signed into. The server decides which
 * of the two it matched; the form does not need to know or ask.
 */
export const signInSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, "validation.identifierRequired")
    .max(200)
    // Case never distinguishes two people here, and someone typing their own
    // handle on a phone keyboard should not be defeated by an autocapital.
    .transform((value) => value.toLowerCase()),
  // No password longer than this can be set, so none longer is worth a scrypt
  // derivation to refuse.
  password: z.string().min(1, "validation.passwordRequired").max(200),
});

/**
 * An address, lowercased.
 *
 * Named once so the account forms, the profile forms and the owner-side
 * first-manager bootstrap ask the same question: a second regex somewhere else
 * is a second answer, and the one that drifts is whichever is not the form's.
 */
export const emailSchema = z
  .email({ message: "validation.invalidEmail" })
  .trim()
  .toLowerCase()
  .max(200);

/**
 * A handle: lowercase letters, digits, and separators between them.
 *
 * Deliberately narrow. A handle is typed from memory, often on a phone, often
 * by someone in a hurry; anything that looks different depending on the
 * keyboard would cost more than it is worth.
 */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/, "validation.usernameFormat")
  // A single character is a malformed handle as much as a stray `@` is, so it
  // is answered by the same sentence rather than by one of Zod's.
  .min(2, "validation.usernameFormat")
  .max(40);

/**
 * The unlock code itself.
 *
 * Four to eight digits, and never one digit repeated: `0000` is the first thing
 * anybody tries, and a code that short only holds up because the server counts
 * the attempts.
 */
const pin = z
  .string()
  .regex(new RegExp(`^${PIN_PATTERN}$`), "validation.pinFormat")
  .refine((value) => !/^(\d)\1+$/.test(value), "validation.pinTooSimple");

export const pinSchema = z.object({ pin });

export const pinSetupSchema = z
  .object({
    // Step-up is `requireRecentPassword` on the action (currentPassword field).
    pin,
    confirmation: z.string(),
  })
  .refine((value) => value.pin === value.confirmation, {
    message: "auth.pinMismatch",
    path: ["confirmation"],
  });

/** One of the holder's passkeys, retired after a session step-up. */
export const passkeyRemoveSchema = z.object({
  id: z.uuid(),
});

/** The holder's TOTP, retired after a session step-up. */
export const totpRemoveSchema = z.object({});

/** A six-digit authenticator code (spaces ignored at the boundary). */
export const totpCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/gu, ""))
    .pipe(z.string().regex(/^\d{6}$/u, "auth.totp.invalidCode")),
});

/**
 * A new account.
 *
 * A handle or an address; at least one, because not everyone running a fleet
 * has an email address and requiring one would exclude them from their own
 * books — the same reason both columns are nullable and a CHECK insists on one
 * of them.
 *
 * Its language is one the application ships, from the list the caller hands
 * over as for `localeChoiceSchema`: any other code would pass the form and
 * meet the `locales` table's foreign key as an internal error.
 */
export function accountInputSchema<const Locales extends readonly [string, ...string[]]>(
  locales: Locales,
) {
  return z
    .object({
      name: shortText,
      role: z.enum(Role),
      username: usernameSchema.nullish(),
      email: emailSchema.nullish(),
      password: newPassword,
      locale: z.enum(locales),
    })
    .refine((value) => Boolean(value.username) || Boolean(value.email), {
      message: "validation.identifierRequired",
      path: ["username"],
    })
    .refine((value) => !passwordIsGuessable(value.password, [value.username, value.email]), {
      message: "validation.passwordGuessable",
      path: ["password"],
    });
}

export type AccountInput = z.infer<ReturnType<typeof accountInputSchema>>;

/**
 * A seat on this fleet for someone who already signs in somewhere.
 *
 * One identifier, the handle or the address they already use. No password:
 * theirs stays, and this fleet does not learn it.
 */
export const membershipGrantSchema = z.object({
  identifier: z.string().trim().min(1, "validation.identifierRequired").max(200),
  role: z.enum(Role),
});

/**
 * The name and the sign-in identifier of an account that already exists.
 *
 * The role is not here: changing it is a separate act, and a partner must not
 * be able to grant it to themselves by posting a field this schema accepts.
 */
export const profileInputSchema = z
  .object({
    name: shortText,
    username: usernameSchema.nullish(),
    email: emailSchema.nullish(),
    reason: shortText,
  })
  .refine((value) => Boolean(value.username) || Boolean(value.email), {
    message: "validation.identifierRequired",
    path: ["username"],
  });

export type ProfileInput = z.infer<typeof profileInputSchema>;

/** A manager correcting someone else's account, including the role. */
export const managedProfileInputSchema = profileInputSchema.safeExtend({
  role: z.enum(Role),
});

export const passwordChangeSchema = z
  .object({
    current: z.string().min(1, "validation.passwordRequired"),
    next: newPassword,
    confirmation: z.string(),
  })
  .refine((value) => value.next === value.confirmation, {
    message: "validation.passwordMismatch",
    path: ["confirmation"],
  })
  // Replacing a password with itself changes nothing — and for a temporary
  // password, which somebody else has seen, it would lift the obligation to
  // choose one of your own while keeping theirs.
  .refine((value) => value.next !== value.current, {
    message: "validation.passwordUnchanged",
    path: ["next"],
  });

/**
 * A person's data erased — an account's, or a driver's who has left.
 * Irreversible, so the acknowledgement is part of the input.
 */
export const erasureInputSchema = z.object({ id: z.uuid(), acknowledged: acknowledgement });

/**
 * The language an account reads the application in, among those it ships.
 *
 * The list is the i18n package's, which the domain does not import; the caller
 * hands it over and gets back a schema that refuses anything else.
 */
export function localeChoiceSchema<const Locales extends readonly [string, ...string[]]>(
  locales: Locales,
) {
  return z.object({ locale: z.enum(locales) });
}

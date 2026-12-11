import { firstParam, type SearchValue } from "@/lib/search-params";

/**
 * The notice a sign-in link may ask for: the key that words it, and the tone
 * it is said in.
 *
 * Read from the query string, so anything may arrive. An own-property check,
 * not `in`: `?notice=constructor` or `?notice=toString` is "in" every object
 * literal through its prototype, and used to hand the translator a function
 * instead of a key — the page crashed on a link anyone could send.
 */

const NOTICES = {
  signedOut: { messageKey: "signedOut", tone: "positive" },
  passwordChanged: { messageKey: "passwordChanged", tone: "positive" },
  // A new password chosen through the link sent to the account's address.
  passwordReset: { messageKey: "passwordResetDone", tone: "positive" },
  everywhere: { messageKey: "signedOutEverywhere", tone: "positive" },
  // Eight wrong codes: the device is back on the password, and is told so
  // here, on the form it now has to use, rather than on the code form it lost.
  pinLockedOut: { messageKey: "pinLockedOut", tone: "warning" },
} as const;

export type SignInNotice = (typeof NOTICES)[keyof typeof NOTICES];

export function signInNotice(requested: SearchValue): SignInNotice | null {
  const value = firstParam(requested);
  if (!value || !Object.hasOwn(NOTICES, value)) return null;
  return NOTICES[value as keyof typeof NOTICES];
}

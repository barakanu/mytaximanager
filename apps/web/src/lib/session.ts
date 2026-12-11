import "server-only";

import type { Route } from "next";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isFleetManager } from "@mtm/domain";
import {
  type AccountFleet,
  isPlatformOperator,
  type SignedInAccount,
  closeSession as closeStoredSession,
  openSession as openStoredSession,
  resolveSession,
  switchSessionFleet,
} from "@mtm/services";
import { cookieSecurity } from "@mtm/services/environment";
import { bindRequestActor, bindRequestFleet } from "@/lib/active-fleet";
import { enrollMfaHref } from "@/lib/routes";
// Every door comes through here, so every act a request records is given its
// address and device (`@/lib/audit-origin`).
import "@/lib/audit-origin";

/**
 * The session as the application sees it.
 *
 * Storage lives in the services package; what remains here is the part that
 * belongs to the framework: reading the cookie, setting it, and deciding where
 * to send someone who is not allowed through.
 *
 * Sessions last thirty days. The manager works from a phone on an unreliable
 * connection; a shorter idle timeout would push him out of the tool. A session
 * stays revocable server-side, WebAuthn MFA is required at sign-in, and the
 * handful of acts that cannot be taken back ask for the password again
 * (`@/lib/reauth`).
 *
 * The session is resolved once per render: the layout and the page both need
 * the signed-in account, and without `cache` that is two identical database
 * hits. Every reader binds the request's fleet again (`bindRequestFleet`),
 * which costs nothing and keeps the binding beside the read.
 */

const SESSION_COOKIE = "mtm_session";

/**
 * Whether cookies are Secure: `COOKIE_SECURE`, else the build, else `APP_URL`.
 *
 * The rule is `cookieSecurity` (`@mtm/platform/security`, reached through
 * `@mtm/services/environment`), the one reader of `COOKIE_SECURE`, shared with
 * the Strict-Transport-Security header and with the refusal that keeps a
 * deployment from forcing it off.
 */
export function cookieIsSecure(): boolean {
  return cookieSecurity(process.env).secure;
}

/**
 * The name a cookie is stored under.
 *
 * `__Host-` whenever the cookie is Secure: the browser then refuses the cookie
 * unless it is Secure, has no `Domain` and covers the whole path, so a sibling
 * host — the object store's name — or a plain-http page on the same name can
 * neither set nor shadow it. A plain-http development server cannot use the
 * prefix and keeps the bare name.
 *
 * Renaming made every cookie issued under the old name meaningless. Nothing
 * reads the old name, so such a browser is simply signed out; the helpers below
 * delete it when they meet it.
 */
export function cookieName(base: string): string {
  return cookieIsSecure() ? `__Host-${base}` : base;
}

/**
 * The attributes every cookie of ours is set — and deleted — with.
 *
 * Deleted with them too: a browser ignores a `Set-Cookie` for a `__Host-` name
 * that is not Secure, so a bare `delete(name)` would leave the cookie standing.
 */
export function cookieAttributes() {
  return { httpOnly: true, sameSite: "lax" as const, secure: cookieIsSecure(), path: "/" };
}

export type SignedInUser = SignedInAccount;

/**
 * Opens a session and sets the cookie. Only callable from a Server Action.
 *
 * A session this browser already presents is closed first. Signing in again —
 * as someone else, or after the unlock screen — used to leave the previous row
 * valid for the rest of its lifetime, held by nothing but a cookie that had
 * just been overwritten.
 */
export async function openSession(
  userId: string,
  options?: Parameters<typeof openStoredSession>[1],
): Promise<void> {
  const store = await cookies();
  const name = cookieName(SESSION_COOKIE);
  const previous = store.get(name)?.value;
  if (previous) await closeStoredSession(previous);

  const { token, expiresAt } = await openStoredSession(userId, options);
  if (name !== SESSION_COOKIE) store.delete({ name: SESSION_COOKIE, path: "/" });
  store.set(name, token, { ...cookieAttributes(), expires: expiresAt });
}

export async function closeSession(): Promise<void> {
  const store = await cookies();
  const name = cookieName(SESSION_COOKIE);
  const token = store.get(name)?.value;
  try {
    if (token) await closeStoredSession(token);
  } finally {
    // The cookie goes whatever the database answered: closing the row also
    // writes the sign-out to the trail, and a write that failed must not leave
    // this browser holding a session it was told is closed.
    store.delete({ name, ...cookieAttributes() });
    if (name !== SESSION_COOKIE) store.delete({ name: SESSION_COOKIE, path: "/" });
  }
}

/**
 * Points this browser's session at another fleet the account belongs to.
 *
 * Bound for the rest of the request (`bindRequestFleet`) so the next RSC
 * queries already see the new tenant under RLS.
 */
export async function switchActiveFleet(fleetId: string): Promise<AccountFleet> {
  const token = (await cookies()).get(cookieName(SESSION_COOKIE))?.value;
  if (!token) redirect("/sign-in");
  const fleet = await switchSessionFleet(token, fleetId);
  bindRequestFleet(fleet.fleetId);
  return fleet;
}

/**
 * Whatever session the cookie holds, including one opened with a temporary
 * password.
 *
 * Almost nothing should call this. A session whose account still owes a
 * password of its own is good for exactly two things — choosing that password,
 * and knowing which language to ask in — and every other caller wants
 * `readCurrentUser` or `requireUser`, which refuse it.
 */
export async function readSignedInSession(): Promise<SignedInUser | null> {
  const session = await resolveRequestSession();
  // Bound even when null: a visitor's request then names no fleet at all.
  bindRequestFleet(session?.fleetId);
  bindRequestActor(session?.id);
  return session;
}

/** The cookie's session, resolved once per render. */
const resolveRequestSession = cache(async (): Promise<SignedInUser | null> => {
  const token = (await cookies()).get(cookieName(SESSION_COOKIE))?.value;
  return token ? await resolveSession(token) : null;
});

/**
 * The current user, or `null` when there is no session that may be used.
 *
 * A session opened with a temporary password reads as none at all. That is
 * what keeps every route handler — sync, exports, attachments, push — closed to
 * it without each of them having to remember: they already refuse `null`.
 */
export async function readCurrentUser(): Promise<SignedInUser | null> {
  const session = await readSignedInSession();
  return session && !session.mustChangePassword && !session.mustEnrollMfa ? session : null;
}

/**
 * Requires a usable session.
 *
 * No session goes to sign-in. A session that still owes a password or a passkey
 * goes to the matching enrollment screen, from every page and every server
 * action that calls this — which is all of them — so there is no path around it.
 */
export async function requireUser(): Promise<SignedInUser> {
  const session = await readSignedInSession();
  if (!session) redirect("/sign-in");
  if (session.mustChangePassword) redirect("/change-password");
  if (session.mustEnrollMfa) redirect(enrollMfaHref());
  return session;
}

/** For the change-password screen only: a session that still owes a password. */
export async function requirePendingPasswordChange(): Promise<SignedInUser> {
  const session = await readSignedInSession();
  if (!session) redirect("/sign-in");
  if (!session.mustChangePassword) redirect("/");
  return session;
}

/** For the WebAuthn enrollment screen only: a session that still owes a passkey. */
export async function requirePendingMfaEnrollment(): Promise<SignedInUser> {
  const session = await readSignedInSession();
  if (!session) redirect("/sign-in");
  if (session.mustChangePassword) redirect("/change-password");
  if (!session.mustEnrollMfa) redirect("/");
  return session;
}

/**
 * Requires a fleet-manager role (manager or managing partner) on a page only
 * they may open; anyone else is sent to `fallback`.
 *
 * Only they record operations; remote partners read and register their own
 * contributions. The separation keeps an entry made from another continent,
 * without knowledge of the ground, from contradicting the daily record.
 *
 * The fallback is the screen the page belongs to — the list a "new" form adds
 * to, the settings a section sits in — so a partner who follows a manager's
 * link lands where they may read what the page would have changed. The pages
 * used to guard themselves three ways and sent the same partner to three
 * different places.
 */
export async function requireManagerPage(fallback: Route): Promise<SignedInUser> {
  const user = await requireUser();
  if (!isFleetManager(user.role)) redirect(fallback);
  return user;
}

/**
 * Requires an account that runs the platform, for the operator's console.
 *
 * Anyone else meets the page that does not exist: the console is not a door
 * a customer should learn is there.
 */
export async function requirePlatformOperator(): Promise<SignedInUser> {
  const user = await requireUser();
  if (!(await isPlatformOperator(user.id))) notFound();
  return user;
}

/**
 * What a form-bound action answers instead of a user: the catalogue key its
 * form shows in place of a result. The shape is `FormState`'s error half.
 */
export interface FormAnswer {
  readonly errorKey: string;
}

/** The session is gone, or still owes a password: sign in again. */
const SESSION_LAPSED: FormAnswer = { errorKey: "errors.NON_AUTHENTICATED" };

/** Signed in, but not as someone this action is for. */
const NOT_ALLOWED: FormAnswer = { errorKey: "errors.NOT_AUTHORISED" };

export function isFormAnswer(value: SignedInUser | FormAnswer): value is FormAnswer {
  return "errorKey" in value;
}

/**
 * The session an action bound to a form runs under — or what to answer when
 * there is none.
 *
 * `requireUser` redirects, and that is right for a page and for a plain form
 * post that has nothing else to say. A form bound to a server action is
 * another matter: the router follows the redirect the action threw even though
 * the form catches the rejection, and the sign-in page replaces the form with
 * everything typed into it — a 200-character reason for a void, typed into an
 * application left open overnight, gone. So such an action answers the lapse
 * as a state, and `RecordForm` shows it with a way to sign in beside the fields
 * that still hold what was typed.
 *
 * A session that still owes a password reads as lapsed too: signing in is how
 * it gets to the change-password screen.
 */
export async function userForAction(): Promise<SignedInUser | FormAnswer> {
  const session = await readSignedInSession();
  if (!session || session.mustChangePassword || session.mustEnrollMfa) return SESSION_LAPSED;
  return session;
}

/** `userForAction`, for the console's actions: the operator, or a refusal. */
export async function operatorForAction(): Promise<SignedInUser | FormAnswer> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  return (await isPlatformOperator(user.id)) ? user : NOT_ALLOWED;
}

/** `userForAction`, for the actions only a fleet manager may run. */
export async function managerForAction(): Promise<SignedInUser | FormAnswer> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  return isFleetManager(user.role) ? user : NOT_ALLOWED;
}

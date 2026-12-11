import "server-only";

import { cookies } from "next/headers";
import { cookieAttributes, cookieName } from "@/lib/session";

/**
 * The device marker behind the unlock code.
 *
 * Deliberately separate from the session cookie and deliberately longer-lived:
 * it outlives signing out, which is the whole reason the code is worth having.
 * It carries no authority on its own — the server will not open a session for
 * a marker alone — so its loss is an inconvenience rather than a breach.
 *
 * Named with the same `__Host-` rule as the session cookie (`cookieName`).
 */

const DEVICE_COOKIE = "mtm_device";
const LIFETIME_DAYS = 365;

export async function readDeviceToken(): Promise<string | null> {
  return (await cookies()).get(cookieName(DEVICE_COOKIE))?.value ?? null;
}

export async function writeDeviceToken(token: string): Promise<void> {
  const store = await cookies();
  const name = cookieName(DEVICE_COOKIE);
  if (name !== DEVICE_COOKIE) store.delete({ name: DEVICE_COOKIE, path: "/" });
  store.set(name, token, {
    ...cookieAttributes(),
    expires: new Date(Date.now() + LIFETIME_DAYS * 24 * 3600 * 1000),
  });
}

export async function clearDeviceToken(): Promise<void> {
  const store = await cookies();
  const name = cookieName(DEVICE_COOKIE);
  store.delete({ name, ...cookieAttributes() });
  if (name !== DEVICE_COOKIE) store.delete({ name: DEVICE_COOKIE, path: "/" });
}

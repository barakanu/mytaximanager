import "server-only";

import { cookies } from "next/headers";
import { cookieAttributes, cookieName } from "@/lib/session";

const MFA_PENDING_COOKIE = "mtm_mfa";

export async function writeMfaPendingToken(token: string, expiresAt: Date): Promise<void> {
  const store = await cookies();
  const name = cookieName(MFA_PENDING_COOKIE);
  if (name !== MFA_PENDING_COOKIE) store.delete({ name: MFA_PENDING_COOKIE, path: "/" });
  store.set(name, token, { ...cookieAttributes(), expires: expiresAt });
}

export async function readMfaPendingToken(): Promise<string | null> {
  return (await cookies()).get(cookieName(MFA_PENDING_COOKIE))?.value ?? null;
}

export async function clearMfaPendingToken(): Promise<void> {
  const store = await cookies();
  const name = cookieName(MFA_PENDING_COOKIE);
  store.delete({ name, ...cookieAttributes() });
  if (name !== MFA_PENDING_COOKIE) store.delete({ name: MFA_PENDING_COOKIE, path: "/" });
}

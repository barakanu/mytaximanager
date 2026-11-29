/**
 * Client calls for TOTP enroll / assert (JSON routes, like WebAuthn).
 */

export type TotpClientResult =
  { readonly ok: true } | { readonly ok: false; readonly errorKey: string };

export type TotpBeginResult =
  | {
      readonly ok: true;
      readonly secretBase32: string;
      readonly qrSvg: string;
      readonly otpauthUri: string;
    }
  | { readonly ok: false; readonly errorKey: string };

async function readErrorKey(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { errorKey?: string };
    return body.errorKey ?? fallback;
  } catch {
    return fallback;
  }
}

export async function beginTotpSetup(): Promise<TotpBeginResult> {
  const response = await fetch("/api/totp/enroll/begin", { method: "POST" });
  if (!response.ok) {
    return { ok: false, errorKey: await readErrorKey(response, "auth.totp.beginFailed") };
  }
  const body = (await response.json()) as {
    secretBase32: string;
    qrSvg: string;
    otpauthUri: string;
  };
  return {
    ok: true,
    secretBase32: body.secretBase32,
    qrSvg: body.qrSvg,
    otpauthUri: body.otpauthUri,
  };
}

export async function confirmTotpEnrollment(code: string): Promise<TotpClientResult> {
  const response = await fetch("/api/totp/enroll/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    return { ok: false, errorKey: await readErrorKey(response, "auth.totp.confirmFailed") };
  }
  return { ok: true };
}

export async function assertTotp(code: string): Promise<TotpClientResult> {
  const response = await fetch("/api/totp/assert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    return { ok: false, errorKey: await readErrorKey(response, "auth.invalidCredentials") };
  }
  return { ok: true };
}

/** TOTP step-up on an open session (stamps reauth, does not open a session). */
export async function stepUpTotp(code: string): Promise<TotpClientResult> {
  const response = await fetch("/api/totp/step-up", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    return { ok: false, errorKey: await readErrorKey(response, "auth.invalidCredentials") };
  }
  return { ok: true };
}

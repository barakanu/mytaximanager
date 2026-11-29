import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

/**
 * One WebAuthn trip: options from the server, the browser's authenticator,
 * then the attestation or assertion back. Assert, first enrollment and
 * "add another" on the security screen all use this; the UI only differs in
 * when it starts and what it does after.
 */

type CeremonyKind = "assert" | "register" | "step-up";

const PATHS = {
  assert: {
    options: "/api/webauthn/assert/options",
    verify: "/api/webauthn/assert/verify",
  },
  register: {
    options: "/api/webauthn/register/options",
    verify: "/api/webauthn/register/verify",
  },
  "step-up": {
    options: "/api/webauthn/step-up/options",
    verify: "/api/webauthn/step-up/verify",
  },
} as const;

const FALLBACK: Record<CeremonyKind, string> = {
  assert: "auth.mfa.challengeInvalid",
  register: "auth.mfa.registrationFailed",
  "step-up": "auth.mfa.challengeInvalid",
};

export type CeremonyResult = { ok: true } | { ok: false; errorKey: string };

type StartedBody<Options> = {
  errorKey?: string;
  challengeId?: string;
  options?: Options;
};

async function postJson<T>(url: string, body?: unknown): Promise<{ ok: boolean; body: T }> {
  const response = await fetch(url, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  return { ok: response.ok, body: (await response.json()) as T };
}

/** Run the ceremony for `kind`. Never throws: a cancelled prompt is a failure key. */
export async function runWebAuthnCeremony(kind: CeremonyKind): Promise<CeremonyResult> {
  const paths = PATHS[kind];
  const fallback = FALLBACK[kind];

  if (kind === "assert" || kind === "step-up") {
    const started = await postJson<StartedBody<PublicKeyCredentialRequestOptionsJSON>>(
      paths.options,
    );
    if (!started.ok || !started.body.options || !started.body.challengeId) {
      return { ok: false, errorKey: started.body.errorKey ?? fallback };
    }
    let response;
    try {
      response = await startAuthentication({ optionsJSON: started.body.options });
    } catch {
      return { ok: false, errorKey: fallback };
    }
    return finish(paths.verify, started.body.challengeId, response, fallback);
  }

  const started = await postJson<StartedBody<PublicKeyCredentialCreationOptionsJSON>>(
    paths.options,
  );
  if (!started.ok || !started.body.options || !started.body.challengeId) {
    return { ok: false, errorKey: started.body.errorKey ?? fallback };
  }
  let response;
  try {
    response = await startRegistration({ optionsJSON: started.body.options });
  } catch {
    return { ok: false, errorKey: fallback };
  }
  return finish(paths.verify, started.body.challengeId, response, fallback);
}

async function finish(
  verifyPath: string,
  challengeId: string,
  response: unknown,
  fallback: string,
): Promise<CeremonyResult> {
  const finished = await postJson<{ errorKey?: string; ok?: boolean }>(verifyPath, {
    challengeId,
    response,
  });
  if (!finished.ok || finished.body.errorKey) {
    return { ok: false, errorKey: finished.body.errorKey ?? fallback };
  }
  return { ok: true };
}

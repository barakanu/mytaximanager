/**
 * What a deployed process must not run with.
 *
 * Narrower than `assessProductionEnv` (`production-env.ts`), which judges the
 * host's `.env` before anything starts: the app and worker never hold
 * `POSTGRES_*` or `AGE_PUBLIC_KEY` as their job (compose may still pass the
 * public age key through `.env`; that is not this check). They do hold the
 * public origins and the object-store credential — leaving those at the local
 * compose defaults is a deployment that looks up while talking to the wrong
 * place.
 *
 * `COOKIE_SECURE` is judged here too, through the one rule that reads it
 * (`cookie-security.ts`): forcing it off is a deployment that hands out
 * non-Secure, unprefixed cookies. So are `MTM_ARGON2_MEMORY_KIB` and
 * `MTM_SCRYPT_COST`, which exist to make the test suites' hashing cheap, and
 * `MTM_SKIP_BREACHED_PASSWORD_CHECK`, which turns off the breach corpus —
 * none of those have any business in a deployment.
 *
 * Enforced where `MTM_REFUSE_INSECURE_PRODUCTION=1`, which the `runner` and
 * `worker` images set, exactly as `MTM_REFUSE_FOREIGN_SECRETS` is. That flag is
 * the one sign of a deployment: not `NODE_ENV=production`, because the
 * end-to-end suite serves the production bundle on http://127.0.0.1 against the
 * local object store, and must keep starting.
 */

import { cookieSecurity } from "./cookie-security";
import {
  type ProductionFinding,
  isHttpsOrigin,
  isLocalOnly,
  isReportableContact,
  present,
} from "./production-env";

function insecureProductionRuntime(
  environment: Readonly<Record<string, string | undefined>>,
): ProductionFinding[] {
  if (environment.MTM_REFUSE_INSECURE_PRODUCTION !== "1") return [];

  const findings: ProductionFinding[] = [];

  for (const name of ["APP_URL", "STORAGE_PUBLIC_URL"] as const) {
    const value = environment[name];
    if (!present(value)) {
      findings.push({ level: "error", name, reason: "required in a deployment" });
      continue;
    }
    if (!isHttpsOrigin(value)) {
      findings.push({
        level: "error",
        name,
        reason: "must be an https origin in a deployment",
      });
    }
  }

  for (const name of ["STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"] as const) {
    const value = environment[name];
    if (!present(value) || isLocalOnly(value)) {
      findings.push({
        level: "error",
        name,
        reason: "the local-compose default is refused in a deployment",
      });
    }
  }

  // An override for TLS terminated at a proxy: it may force Secure on, never
  // off. Turned off, the session and device cookies of a deployment lose both
  // `Secure` and the `__Host-` prefix, and the prefix is what stops a sibling
  // host — the object store's name — shadowing them.
  const cookies = cookieSecurity(environment);
  if (cookies.forced && !cookies.secure) {
    findings.push({
      level: "error",
      name: "COOKIE_SECURE",
      reason: "may force Secure cookies on, never off, in a deployment",
    });
  }

  if (present(environment.MTM_SCRYPT_COST)) {
    findings.push({
      level: "error",
      name: "MTM_SCRYPT_COST",
      reason: "lowers the legacy scrypt work factor, for test suites only",
    });
  }

  if (present(environment.MTM_ARGON2_MEMORY_KIB)) {
    findings.push({
      level: "error",
      name: "MTM_ARGON2_MEMORY_KIB",
      reason: "lowers the Argon2id memory cost, for test suites only",
    });
  }

  if (environment.MTM_SKIP_BREACHED_PASSWORD_CHECK === "1") {
    findings.push({
      level: "error",
      name: "MTM_SKIP_BREACHED_PASSWORD_CHECK",
      reason: "turns off the breached-password corpus check, for test suites only",
    });
  }

  if (environment.MTM_SKIP_WEBAUTHN_ENROLLMENT === "1") {
    findings.push({
      level: "error",
      name: "MTM_SKIP_WEBAUTHN_ENROLLMENT",
      reason: "turns off required WebAuthn enrollment, for test suites only",
    });
  }

  // security.txt falls back to a placeholder mailbox when this is empty.
  // A deployment that boots must not advertise an address nobody reads.
  const contact = environment.MTM_SECURITY_CONTACT;
  if (!present(contact) || !isReportableContact(contact)) {
    findings.push({
      level: "error",
      name: "MTM_SECURITY_CONTACT",
      reason: "must be a mailto: or https: URI, not an example.com placeholder",
    });
  }

  return findings;
}

/** Throws when enforcement is on and the process holds an insecure setting. */
export function refuseInsecureProduction(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const findings = insecureProductionRuntime(environment);
  if (findings.length === 0) return;
  throw new Error(
    `Production process refused to start: ${findings
      .map((finding) => `${finding.name} (${finding.reason})`)
      .join("; ")}.`,
  );
}

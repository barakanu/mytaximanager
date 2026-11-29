# Security playbooks

Short runbooks for the signals in `security-events.md`.

## Stolen session cookie

1. Identify the account from `sessions` / `connection_events`.
2. Reset the password (manager screen or break-glass): that closes sessions and
   purges every passkey and every TOTP secret so an authenticator enrolled by
   an attacker does not remain. Or `closeAllSessions` if the password is still
   trusted (that alone leaves factors bound).
3. Check recent `audit_events` for writes after the suspected theft, including
   `WEBAUTHN_REGISTERED` / `WEBAUTHN_REMOVED` / `TOTP_REGISTERED` / `TOTP_REMOVED`.
4. After the holder chooses a new password, a second factor is enrolled again
   under Settings (every account owes one). Self-serve removal of a passkey,
   TOTP or unlock code asks for a step-up (password, passkey or TOTP), so a
   stolen session alone cannot drop a factor. The last remaining factor cannot
   be removed while the account owes MFA.

## Lost phone with a remembered PIN

1. From another signed-in browser, open Settings → Security and forget that
   trusted device by its row (any listed device, not only the current one), or
   sign out everywhere.
2. If the phone is still in the fourteen-day MFA window, a correct PIN alone
   would open a session until the stamp ages out — forgetting the device ends
   that path immediately. After fourteen days without MFA on that browser, a
   correct PIN only opens the MFA-pending step.
3. Rotate the password if the phone might also hold a remembered password or
   an unlocked session cookie.

## Credential stuffing / brute force

1. Confirm `SIGN_IN_FAILED` / throttle rows are climbing.
2. If one IP: block at the edge.
3. If one account: leave the throttle; contact the holder out of band.
4. Do not disable HIBP or MFA skip flags in production — start refuses them.

## Ransomware / host compromise

1. Stop the application stack.
2. Restore from the latest age dump that predates the incident
   with `docker/restore.sh --dump <file>`; the steps around it are the
   operator's restore runbook's.
3. Rotate Postgres, object-store and age credentials (`key-rotation.md`).
4. Re-enrol passkeys and TOTP authenticators for every professional account
   after restore if the database was taken from a backup that might have been
   read (TOTP secrets sit as clear bytes under RLS, like WebAuthn public keys).

## Suspected malicious insider

1. Revoke sessions and deactivate the account.
2. Export the audit trail for that actor (`EXPORT` / trail queries).
3. Preserve dumps; do not prune retention early.

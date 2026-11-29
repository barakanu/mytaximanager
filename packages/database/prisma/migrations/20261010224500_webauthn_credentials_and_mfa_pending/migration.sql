-- WebAuthn credentials, short-lived challenges, and the MFA-pending cookie
-- row. Audit actions for enrolment, removal and a failed assertion join the
-- known list. The trail is never rewritten: this migration refuses to run
-- over a row naming anything else, and names the rule. They are listed,
-- read-only, by:
--
--   SELECT id, action, "entityType", "entityId", "occurredAt"
--     FROM audit_events
--    WHERE action NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
--                         'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
--                         'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
--                         'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
--                         'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
--                         'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED')
--    ORDER BY "occurredAt", id;

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders
      FROM "audit_events"
     WHERE "action" NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
                            'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
                            'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
                            'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
                            'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
                            'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED');
    IF offenders > 0 THEN
        RAISE EXCEPTION 'An audit event names an action the application knows, and % event(s) do not. List them with the query at the top of this migration; the trail is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_action_known";

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_known" CHECK ("action" IN (
  'CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
  'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
  'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
  'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
  'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
  'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED'
));

CREATE TABLE "webauthn_credentials" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT,
    "label" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webauthn_credentials_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "webauthn_challenges" (
    "id" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webauthn_challenges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "webauthn_challenges_purpose_known" CHECK ("purpose" IN ('registration', 'authentication'))
);

CREATE TABLE "mfa_pending" (
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expectedPasswordHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_pending_pkey" PRIMARY KEY ("tokenHash")
);

CREATE UNIQUE INDEX "webauthn_credentials_credentialId_key" ON "webauthn_credentials"("credentialId");
CREATE INDEX "webauthn_credentials_userId_idx" ON "webauthn_credentials"("userId");
CREATE INDEX "webauthn_challenges_userId_idx" ON "webauthn_challenges"("userId");
CREATE INDEX "webauthn_challenges_expiresAt_idx" ON "webauthn_challenges"("expiresAt");
CREATE INDEX "mfa_pending_userId_idx" ON "mfa_pending"("userId");
CREATE INDEX "mfa_pending_expiresAt_idx" ON "mfa_pending"("expiresAt");

ALTER TABLE "webauthn_credentials" ADD CONSTRAINT "webauthn_credentials_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "webauthn_challenges" ADD CONSTRAINT "webauthn_challenges_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "mfa_pending" ADD CONSTRAINT "mfa_pending_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "webauthn_credentials_created_at_is_frozen" BEFORE UPDATE ON "webauthn_credentials"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "webauthn_challenges_created_at_is_frozen" BEFORE UPDATE ON "webauthn_challenges"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "mfa_pending_created_at_is_frozen" BEFORE UPDATE ON "mfa_pending"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();

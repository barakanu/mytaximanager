-- TOTP as a second factor beside passkeys. The platform rule becomes "a
-- second factor" (passkey or verified TOTP). Audit actions for TOTP join the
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
--                         'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
--                         'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
--                         'OPERATOR_GRANTED', 'OPERATOR_REVOKED',
--                         'TOTP_REGISTERED', 'TOTP_REMOVED')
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
                            'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
                            'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
                            'OPERATOR_GRANTED', 'OPERATOR_REVOKED',
                            'TOTP_REGISTERED', 'TOTP_REMOVED');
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
  'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
  'AUTHORIZATION_DENIED', 'RESET_LINK_SENT', 'SIGN_IN_UNBLOCKED',
  'OPERATOR_GRANTED', 'OPERATOR_REVOKED',
  'TOTP_REGISTERED', 'TOTP_REMOVED'
));

CREATE TABLE "totp_credentials" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "secret" BYTEA NOT NULL,
    "label" TEXT,
    "verifiedAt" TIMESTAMPTZ(3),
    "lastStep" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "totp_credentials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "totp_credentials_userId_key" ON "totp_credentials"("userId");

ALTER TABLE "totp_credentials" ADD CONSTRAINT "totp_credentials_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "totp_credentials_created_at_is_frozen" BEFORE UPDATE ON "totp_credentials"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();

-- requirePasskey → requireMfa: a passkey or a verified TOTP counts.
ALTER TABLE "platform_settings" RENAME COLUMN "requirePasskey" TO "requireMfa";

DROP TRIGGER "platform_settings_facts_are_fixed" ON "platform_settings";
CREATE TRIGGER "platform_settings_facts_are_fixed" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('requireMfa', 'updatedAt');

CREATE OR REPLACE FUNCTION "platform_settings_are_the_operators"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."requireMfa" IS DISTINCT FROM OLD."requireMfa"
       AND NOT "is_platform_operator"()
       AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
    THEN
        RAISE EXCEPTION 'platform_settings_are_the_operators: only a platform operator changes whether a second factor is required'
          USING ERRCODE = '42501', CONSTRAINT = 'platform_settings_are_the_operators';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "platform_settings_are_not_deleted" ON "platform_settings";
CREATE TRIGGER "platform_settings_are_not_deleted" BEFORE DELETE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('The platform MFA rule is one row; it is changed, never removed');

-- Coverage: accounts that can sign in, and how many hold neither factor.
DROP FUNCTION IF EXISTS "platform_passkey_coverage"();
CREATE FUNCTION "platform_mfa_coverage"()
RETURNS TABLE (accounts integer, "without" integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT count(*)::integer,
         count(*) FILTER (WHERE NOT EXISTS (
           SELECT 1 FROM "webauthn_credentials" w WHERE w."userId" = u.id)
           AND NOT EXISTS (
           SELECT 1 FROM "totp_credentials" t
            WHERE t."userId" = u.id AND t."verifiedAt" IS NOT NULL))::integer
    FROM "users" u
   WHERE u."isActive"
     AND EXISTS (SELECT 1 FROM "memberships" m WHERE m."userId" = u.id AND m."isActive");
END;
$$;

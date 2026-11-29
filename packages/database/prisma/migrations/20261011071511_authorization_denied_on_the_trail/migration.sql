-- AUTHORIZATION_DENIED joins the known audit actions. The trail is never
-- rewritten: this migration refuses to run over a row naming anything else.
-- List offenders, read-only, by:
--
--   SELECT id, action, "entityType", "entityId", "occurredAt"
--     FROM audit_events
--    WHERE action NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
--                         'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
--                         'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
--                         'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED',
--                         'VIEW', 'EXPORT', 'SIGN_OUT', 'SIGN_IN_FAILED', 'UNLOCK_FAILED',
--                         'WEBAUTHN_REGISTERED', 'WEBAUTHN_REMOVED', 'MFA_FAILED',
--                         'AUTHORIZATION_DENIED')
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
                            'AUTHORIZATION_DENIED');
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
  'AUTHORIZATION_DENIED'
));

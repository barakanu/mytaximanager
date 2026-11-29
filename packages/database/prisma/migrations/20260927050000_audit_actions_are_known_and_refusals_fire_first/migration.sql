-- An audit event names an action the application knows, and a connection
-- event's refusal fires before its repair.
--
-- `audit_events.action` was text under nothing but "not blank": the history
-- screen labels each action and a revert asks which of them can be undone,
-- both from the domain's `AuditAction`, and a row naming anything else — a
-- typo in a maintenance script, a tool that invented a word — would show as a
-- raw key and be neither revertible nor refused. The CHECK below allows
-- exactly `AuditAction`'s members (`domain-vocabulary.test.ts` holds the two
-- together) and replaces the "not blank" one it implies.
--
-- The audit trail is never rewritten: this migration refuses to run over a
-- row naming another action, and names the rule; a person decides. They are
-- listed, read-only, by:
--
--   SELECT id, action, "entityType", "entityId", "occurredAt"
--     FROM audit_events
--    WHERE action NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
--                         'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
--                         'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
--                         'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED')
--    ORDER BY "occurredAt", id;
--
-- Triggers on one event fire in name order, and the baseline chose its names
-- so a refusal comes before a repair. On `connection_events` it did not:
-- `connection_events_created_at_is_frozen` put a moved `createdAt` back before
-- `connection_events_scrub_only` could refuse it, so a change the refusal
-- names was repaired in silence instead. The refusal already covers
-- `createdAt` — a connection's moment is the record — so the repair goes, and
-- the refusal is the one trigger an UPDATE meets. `freeze_created_at` stays
-- on the sessions, devices and push subscriptions, whose rows do move.

DO $$
DECLARE
    offenders INTEGER;
BEGIN
    SELECT count(*) INTO offenders
      FROM "audit_events"
     WHERE "action" NOT IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT',
                            'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED',
                            'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN',
                            'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED');
    IF offenders > 0 THEN
        RAISE EXCEPTION 'An audit event names an action the application knows, and % event(s) do not. List them with the query at the top of this migration; the trail is never rewritten, so a person decides.', offenders;
    END IF;
END;
$$;

ALTER TABLE "audit_events"
  DROP CONSTRAINT "audit_events_action_not_blank",
  ADD CONSTRAINT "audit_events_action_known" CHECK ("action" IN ('CREATE', 'UPDATE', 'DELETE', 'VOID', 'CORRECT', 'REVERT', 'ANONYMIZE', 'DEACTIVATE', 'REACTIVATE', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'PIN_SET', 'PIN_CLEARED', 'DEVICE_FORGOTTEN', 'SESSION_REVOKED', 'SESSIONS_CLOSED', 'PERIOD_CLOSED'));

DROP TRIGGER "connection_events_created_at_is_frozen" ON "connection_events";

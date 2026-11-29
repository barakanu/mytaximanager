-- Counts the console watches across every fleet. A plain SELECT on
-- audit_events under the operator's actor sees only the current fleet (or
-- null); this definer function is the same door as platform_security_events.

CREATE FUNCTION "platform_security_pressure"(p_since timestamptz)
RETURNS TABLE (
  action text,
  n integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT a.action::text, COUNT(*)::integer
    FROM "audit_events" a
   WHERE a."occurredAt" >= p_since
     AND a.action::text = ANY (ARRAY[
       'SIGN_IN_FAILED',
       'MFA_FAILED',
       'AUTHORIZATION_DENIED',
       'EXPORT'
     ])
   GROUP BY a.action;
END;
$$;

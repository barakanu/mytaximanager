-- CONFIRMED → VOIDED may set creditNoteNumber beside status and note.

CREATE OR REPLACE FUNCTION "subscription_payment_is_decided_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."id", NEW."fleetId", NEW."declaredById")
         IS DISTINCT FROM (OLD."id", OLD."fleetId", OLD."declaredById") THEN
        RAISE EXCEPTION 'subscription_payments_decided_once: a payment stays the fleet''s and its declarer''s'
          USING ERRCODE = '23514', CONSTRAINT = 'subscription_payments_decided_once';
    END IF;
    IF OLD."status" = 'DECLARED' AND NEW."status" IN ('CONFIRMED', 'REJECTED') THEN
        RETURN NEW;
    END IF;
    IF OLD."status" = 'CONFIRMED' AND NEW."status" = 'VOIDED'
       AND (to_jsonb(NEW) - ARRAY['status', 'note', 'updatedAt', 'creditNoteNumber'])
           = (to_jsonb(OLD) - ARRAY['status', 'note', 'updatedAt', 'creditNoteNumber'])
       AND (OLD."creditNoteNumber" IS NULL) THEN
        RETURN NEW;
    END IF;
    IF NEW IS NOT DISTINCT FROM OLD THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'subscription_payments_decided_once: a % payment cannot become %', OLD."status", NEW."status"
      USING ERRCODE = '23514', CONSTRAINT = 'subscription_payments_decided_once';
END;
$$;

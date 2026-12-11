-- Paid invoices need the buyer's postal address and, when a confirmed payment
-- is voided, a credit note in its own continuous series (AVO-YYYY-NNNN).
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "fleets"
  ADD COLUMN "billingAddress" TEXT;

ALTER TABLE "fleets"
  ADD CONSTRAINT "fleets_billing_address_length"
  CHECK ("billingAddress" IS NULL OR char_length("billingAddress") BETWEEN 1 AND 500);

-- A manager may set the address printed on invoices, like the contact telephone.
DROP TRIGGER IF EXISTS "fleets_facts_are_fixed" ON "fleets";
CREATE TRIGGER "fleets_facts_are_fixed" BEFORE UPDATE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"(
    'name', 'contactPhone', 'billingAddress', 'status', 'trialEndsAt', 'paidThroughOn', 'updatedAt'
  );

ALTER TABLE "subscription_payments"
  ADD COLUMN "creditNoteNumber" TEXT;

CREATE UNIQUE INDEX "subscription_payments_creditNoteNumber_key"
  ON "subscription_payments" ("creditNoteNumber");

ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_credit_note_shape"
  CHECK (
    "creditNoteNumber" IS NULL
    OR "creditNoteNumber" ~ '^AVO-[0-9]{4}-[0-9]{4}$'
  );

ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_credit_note_needs_invoice"
  CHECK (
    "creditNoteNumber" IS NULL
    OR ("receiptNumber" IS NOT NULL AND "status" = 'VOIDED')
  );

-- Return the credit note and the buyer's address with every console payment.
DROP FUNCTION IF EXISTS "platform_payments"();

CREATE FUNCTION "platform_payments"()
RETURNS TABLE (
  id uuid,
  "fleetId" uuid,
  "fleetName" text,
  "fleetReference" text,
  "billingAddress" text,
  "contactPhone" text,
  status text,
  method text,
  amount integer,
  "currencyCode" text,
  months integer,
  plan text,
  "paidOn" date,
  "payerReference" text,
  "coversFrom" date,
  "coversThrough" date,
  "receiptNumber" text,
  "creditNoteNumber" text,
  "decidedAt" timestamptz,
  note text,
  "createdAt" timestamptz,
  "updatedAt" timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT p.id, p."fleetId", f.name, f.reference, f."billingAddress", f."contactPhone",
         p.status, p.method, p.amount, p."currencyCode", p.months, p.plan, p."paidOn",
         p."payerReference", p."coversFrom", p."coversThrough", p."receiptNumber",
         p."creditNoteNumber", p."decidedAt", p.note, p."createdAt", p."updatedAt"
    FROM "subscription_payments" p
    JOIN "fleets" f ON f.id = p."fleetId"
   ORDER BY p."createdAt" DESC;
END;
$$;

-- Databases that already applied 20261017110000 before billingAddress was
-- named on fleets_facts_are_fixed still freeze it; name it here so a manager
-- can set the address printed on invoices.

DROP TRIGGER IF EXISTS "fleets_facts_are_fixed" ON "fleets";
CREATE TRIGGER "fleets_facts_are_fixed" BEFORE UPDATE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"(
    'name', 'contactPhone', 'billingAddress', 'status', 'trialEndsAt', 'paidThroughOn', 'updatedAt'
  );

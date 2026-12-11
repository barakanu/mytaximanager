-- The platform's own coordinates move from the host's environment into the
-- one platform_settings row, which an operator edits from the console: how a
-- fleet pays, how it reaches someone, who sells (terms, privacy, invoices),
-- and where the platform tells its operator about its events.
--
-- Nothing already stored is rewritten: the row gains empty columns and the
-- export VAT regime the invoices printed by default.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "platform_settings"
  ADD COLUMN "paymentMobileMoney" TEXT,
  ADD COLUMN "paymentIban" TEXT,
  ADD COLUMN "paymentAccountName" TEXT,
  ADD COLUMN "paymentInstructions" TEXT,
  ADD COLUMN "supportEmail" TEXT,
  ADD COLUMN "supportWhatsapp" TEXT,
  ADD COLUMN "notifyEmail" TEXT,
  ADD COLUMN "legalName" TEXT,
  ADD COLUMN "legalAddress" TEXT,
  ADD COLUMN "legalEmail" TEXT,
  ADD COLUMN "legalForm" TEXT,
  ADD COLUMN "legalSiret" TEXT,
  ADD COLUMN "legalRcs" TEXT,
  ADD COLUMN "legalVatNumber" TEXT,
  ADD COLUMN "vatRegime" TEXT NOT NULL DEFAULT 'export',
  ADD COLUMN "vatRatePercent" INTEGER NOT NULL DEFAULT 20;

-- An empty field is null, never blank, and none runs on for ever.
ALTER TABLE "platform_settings"
  ADD CONSTRAINT "platform_settings_profile_not_blank" CHECK (
        ("paymentMobileMoney" IS NULL OR btrim("paymentMobileMoney") <> '')
    AND ("paymentIban" IS NULL OR btrim("paymentIban") <> '')
    AND ("paymentAccountName" IS NULL OR btrim("paymentAccountName") <> '')
    AND ("paymentInstructions" IS NULL OR btrim("paymentInstructions") <> '')
    AND ("supportEmail" IS NULL OR btrim("supportEmail") <> '')
    AND ("supportWhatsapp" IS NULL OR btrim("supportWhatsapp") <> '')
    AND ("notifyEmail" IS NULL OR btrim("notifyEmail") <> '')
    AND ("legalName" IS NULL OR btrim("legalName") <> '')
    AND ("legalAddress" IS NULL OR btrim("legalAddress") <> '')
    AND ("legalEmail" IS NULL OR btrim("legalEmail") <> '')
    AND ("legalForm" IS NULL OR btrim("legalForm") <> '')
    AND ("legalSiret" IS NULL OR btrim("legalSiret") <> '')
    AND ("legalRcs" IS NULL OR btrim("legalRcs") <> '')
    AND ("legalVatNumber" IS NULL OR btrim("legalVatNumber") <> '')
  ),
  ADD CONSTRAINT "platform_settings_profile_lengths" CHECK (
        length("paymentMobileMoney") <= 1000
    AND length("paymentIban") <= 64
    AND length("paymentAccountName") <= 200
    AND length("paymentInstructions") <= 1000
    AND length("supportEmail") <= 254
    AND length("supportWhatsapp") <= 40
    AND length("notifyEmail") <= 254
    AND length("legalName") <= 200
    AND length("legalAddress") <= 500
    AND length("legalEmail") <= 254
    AND length("legalForm") <= 100
    AND length("legalSiret") <= 40
    AND length("legalRcs") <= 100
    AND length("legalVatNumber") <= 40
  ),
  ADD CONSTRAINT "platform_settings_vat_regime" CHECK ("vatRegime" IN ('franchise', 'export', 'standard')),
  ADD CONSTRAINT "platform_settings_vat_rate" CHECK ("vatRatePercent" BETWEEN 0 AND 100);

-- The coordinates move; whether a second factor is required still does not.
DROP TRIGGER "platform_settings_facts_are_fixed" ON "platform_settings";
CREATE TRIGGER "platform_settings_facts_are_fixed" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"(
    'paymentMobileMoney', 'paymentIban', 'paymentAccountName', 'paymentInstructions',
    'supportEmail', 'supportWhatsapp', 'notifyEmail',
    'legalName', 'legalAddress', 'legalEmail', 'legalForm', 'legalSiret', 'legalRcs',
    'legalVatNumber', 'vatRegime', 'vatRatePercent', 'updatedAt'
  );

-- Only an operator (or the schema's owner) changes anything on the row: where
-- fleets send their money is the platform's to say, not any signed-in account's.
CREATE OR REPLACE FUNCTION "platform_settings_are_the_operators"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (to_jsonb(NEW) - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'updatedAt')
       AND NOT "is_platform_operator"()
       AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
    THEN
        RAISE EXCEPTION 'platform_settings_are_the_operators: only a platform operator changes the platform''s settings'
          USING ERRCODE = '42501', CONSTRAINT = 'platform_settings_are_the_operators';
    END IF;
    RETURN NEW;
END;
$$;

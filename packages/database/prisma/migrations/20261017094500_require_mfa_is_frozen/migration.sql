-- requireMfa is no longer a switch: every account owes a second factor, and
-- the column stays true. Only updatedAt may move on the singleton row.

UPDATE "platform_settings"
SET "requireMfa" = true
WHERE id = 'current' AND "requireMfa" = false;

DROP TRIGGER "platform_settings_facts_are_fixed" ON "platform_settings";
CREATE TRIGGER "platform_settings_facts_are_fixed" BEFORE UPDATE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('updatedAt');

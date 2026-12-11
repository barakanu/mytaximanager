-- How long an ended immobilisation is still offered to a repair bill is a
-- setting. The garage's invoice often comes after the motorcycle is back, so
-- the expense form offers an immobilisation for some days after its last one.
-- The figure was a literal in the code, thirty; it joins the row a manager
-- tunes from Settings (`fleet_settings`), with thirty as its default — the
-- column's, and `DEFAULT_FLEET_SETTINGS`' in the domain. It decides what a
-- form offers, never what is recorded: a bill may name any immobilisation of
-- its motorcycle that was not voided.
--
-- Safe on existing books: one column is added to the one settings row, filled
-- with the figure the code held; no row is rewritten.
--
-- Rules only over what this migration adds: no row written before can break them.

-- AlterTable
ALTER TABLE "fleet_settings" ADD COLUMN     "repairBillDays" INTEGER NOT NULL DEFAULT 30;

-- ------------------------------------------------------------ Guarantees

-- The bounds are `FLEET_SETTING_BOUNDS.repairBillDays` in `@mtm/domain`, which
-- the form refuses on first. Zero offers only the immobilisations still
-- running.
ALTER TABLE "fleet_settings"
  ADD CONSTRAINT "fleet_settings_repair_bill_days" CHECK ("repairBillDays" BETWEEN 0 AND 365);

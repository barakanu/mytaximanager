-- A status says only what does not last (ADR 2026-09-27, decision 1).
--
-- Rules re-applied after 20260927060000_what_lasts_is_dated's conversion: no row that conversion leaves can break them.
--
-- `motorcycles.status` says whether a motorcycle is still the fleet's
-- (ACTIVE, SOLD); being at the garage or grounded is a stand-down, dated.
-- `drivers.status` says whether a driver is still with the fleet (ACTIVE,
-- LEFT); a suspension is dated. A motorcycle's daily target and maintenance
-- share are its terms, dated. The working days are the working week, dated.
-- What the previous migration carried into those rows leaves here:
--
--   - IN_REPAIR, GROUNDED and SUSPENDED leave their enums. PostgreSQL drops
--     no member of an enum, so each type is swapped for a narrower one. The
--     cast cannot fail: the previous migration turned every IN_REPAIR,
--     GROUNDED and SUSPENDED row into a period and set it ACTIVE. The swap
--     takes with it the CHECK that compares the status with a member of the
--     old type and the trigger that watches the column; both come back as
--     they were, the old rules unchanged.
--   - `dailyTarget` and `maintenanceShare` leave `motorcycles`, and with
--     them the CHECK that held them; its third clause, a purchase price never
--     below zero, comes back on its own, the old rule unchanged.
--   - `operation_working_days` goes: the week in force is `working_weeks`'.

-- --------------------------------------------------------- The two statuses

DROP TRIGGER "motorcycles_keep_their_sale" ON "motorcycles";
ALTER TABLE "motorcycles" DROP CONSTRAINT "motorcycles_sold_has_left_service";

CREATE TYPE "MotorcycleStatus_new" AS ENUM ('ACTIVE', 'SOLD');
ALTER TABLE "motorcycles" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "motorcycles" ALTER COLUMN "status" TYPE "MotorcycleStatus_new" USING ("status"::text::"MotorcycleStatus_new");
ALTER TYPE "MotorcycleStatus" RENAME TO "MotorcycleStatus_old";
ALTER TYPE "MotorcycleStatus_new" RENAME TO "MotorcycleStatus";
DROP TYPE "MotorcycleStatus_old";
ALTER TABLE "motorcycles" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';

ALTER TABLE "motorcycles"
  ADD CONSTRAINT "motorcycles_sold_has_left_service" CHECK ("status" <> 'SOLD' OR "leftServiceOn" IS NOT NULL);
CREATE TRIGGER "motorcycles_keep_their_sale" BEFORE UPDATE OF "status", "leftServiceOn", "acquiredOn" ON "motorcycles"
  FOR EACH ROW EXECUTE FUNCTION "check_motorcycle_keeps_its_sale"();

CREATE TYPE "DriverStatus_new" AS ENUM ('ACTIVE', 'LEFT');
ALTER TABLE "drivers" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "drivers" ALTER COLUMN "status" TYPE "DriverStatus_new" USING ("status"::text::"DriverStatus_new");
ALTER TYPE "DriverStatus" RENAME TO "DriverStatus_old";
ALTER TYPE "DriverStatus_new" RENAME TO "DriverStatus";
DROP TYPE "DriverStatus_old";
ALTER TABLE "drivers" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';

-- ------------------------------------------------------- The motorcycle's terms

ALTER TABLE "motorcycles" DROP CONSTRAINT "motorcycles_parameters_are_sane";
ALTER TABLE "motorcycles" DROP COLUMN "dailyTarget", DROP COLUMN "maintenanceShare";
ALTER TABLE "motorcycles"
  ADD CONSTRAINT "motorcycles_purchase_price_non_negative" CHECK ("purchasePrice" >= 0);

-- ----------------------------------------------------------- The working days

ALTER TABLE "operation_working_days" DROP CONSTRAINT "operation_working_days_operationId_fkey";
DROP TABLE "operation_working_days";

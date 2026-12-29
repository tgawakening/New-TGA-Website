-- Why a cancelled student left, recorded by staff.
-- Additive only: three nullable columns. No foreign keys, no CHECK constraints,
-- no change to existing data.

-- AlterTable
ALTER TABLE `SirahOrder` ADD COLUMN `leftReason` VARCHAR(500) NULL,
    ADD COLUMN `leftReasonBy` VARCHAR(320) NULL,
    ADD COLUMN `leftReasonAt` DATETIME(3) NULL;

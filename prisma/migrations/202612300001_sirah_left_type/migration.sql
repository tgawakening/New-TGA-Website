-- The type of reason a student left, chosen by staff (LEFT_BY_CHOICE,
-- CARD_FAILED, REMOVED_BY_TGA, OTHER).
-- Additive only: one nullable column. No foreign keys, no CHECK constraints,
-- no change to existing data.

-- AlterTable
ALTER TABLE `SirahOrder` ADD COLUMN `leftType` VARCHAR(32) NULL;

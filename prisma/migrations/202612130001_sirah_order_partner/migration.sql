-- Additive only: one nullable column and one index on SirahOrder. No FK, no
-- CHECK, no backfill: existing orders stay NULL, meaning direct TGA.
ALTER TABLE `SirahOrder` ADD COLUMN `partnerCode` VARCHAR(191) NULL;

CREATE INDEX `SirahOrder_partnerCode_idx` ON `SirahOrder`(`partnerCode`);

-- Additive only: four nullable columns on SirahOrder. No FK, no CHECK, no
-- backfill, no index: existing orders stay NULL, meaning no grace access.
ALTER TABLE `SirahOrder`
  ADD COLUMN `graceAccessUntil` DATETIME(3) NULL,
  ADD COLUMN `graceAccessReason` VARCHAR(500) NULL,
  ADD COLUMN `graceAccessGrantedBy` VARCHAR(320) NULL,
  ADD COLUMN `graceAccessGrantedAt` DATETIME(3) NULL;

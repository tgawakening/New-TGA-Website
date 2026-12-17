-- AlterTable
ALTER TABLE `SirahCohort` ADD COLUMN `revenueHostId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `SirahCohort_revenueHostId_idx` ON `SirahCohort`(`revenueHostId`);


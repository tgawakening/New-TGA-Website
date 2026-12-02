-- AlterTable
ALTER TABLE `LmsResource` ADD COLUMN `downloadsAllowed` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `pageCount` INTEGER NULL,
    ADD COLUMN `previewError` VARCHAR(64) NULL,
    ADD COLUMN `previewKey` VARCHAR(191) NULL,
    ADD COLUMN `previewStatus` VARCHAR(16) NULL,
    ADD COLUMN `previewUpdatedAt` DATETIME(3) NULL,
    ADD COLUMN `thumbnailKey` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `LmsResource_previewStatus_previewUpdatedAt_idx` ON `LmsResource`(`previewStatus`, `previewUpdatedAt`);


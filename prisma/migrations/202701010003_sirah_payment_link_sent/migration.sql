-- When staff last opened WhatsApp with a student's payment link, and who did,
-- plus the editable message. Additive only: two nullable columns and one new
-- table, no foreign keys, no CHECK constraints, no change to existing data.
ALTER TABLE `SirahOrder`
    ADD COLUMN `paymentLinkSentAt` DATETIME(3) NULL,
    ADD COLUMN `paymentLinkSentBy` VARCHAR(320) NULL;

CREATE TABLE `SirahPaymentLinkSettings` (
    `id` VARCHAR(32) NOT NULL,
    `message` TEXT NOT NULL,
    `cardMessage` TEXT NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `updatedBy` VARCHAR(320) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The bank account, QR image and notice shown to students who pay manually,
-- entered by staff in the admin. Additive only: one new table, no foreign
-- keys, no CHECK constraints, and no account details in this file.
CREATE TABLE `SirahManualPaymentSettings` (
    `id` VARCHAR(32) NOT NULL,
    `bankName` VARCHAR(120) NOT NULL,
    `accountTitle` VARCHAR(120) NOT NULL,
    `accountNumber` VARCHAR(40) NOT NULL,
    `iban` VARCHAR(34) NOT NULL,
    `noticeText` TEXT NOT NULL,
    `bannerEnabled` BOOLEAN NOT NULL DEFAULT false,
    `qrData` MEDIUMBLOB NULL,
    `qrSha256` VARCHAR(64) NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `updatedBy` VARCHAR(320) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

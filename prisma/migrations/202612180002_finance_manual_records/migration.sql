-- Finance records the payment system does not hold. Additive only: two new
-- tables, no foreign keys (ManualRefund.orderId is a plain column), no CHECKs.

-- Refunds done by hand. SENT ones are deducted in the month they were sent.
CREATE TABLE `ManualRefund` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `studentName` VARCHAR(191) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `account` ENUM('STRIPE', 'AREEJ') NOT NULL,
    `occurredOn` DATE NOT NULL,
    `status` ENUM('SENT', 'PENDING') NOT NULL,
    `note` VARCHAR(500) NULL,
    `createdBy` VARCHAR(320) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `ManualRefund_occurredOn_idx`(`occurredOn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- A referral partner's lump-sum remittance for a month (YYYY-MM).
CREATE TABLE `PartnerRemittance` (
    `id` VARCHAR(191) NOT NULL,
    `partnerName` VARCHAR(191) NOT NULL,
    `periodMonth` VARCHAR(7) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `status` ENUM('PAID', 'UPCOMING') NOT NULL,
    `note` VARCHAR(500) NULL,
    `createdBy` VARCHAR(320) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `PartnerRemittance_periodMonth_idx`(`periodMonth`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

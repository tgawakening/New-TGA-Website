-- Monthly course costs for the teacher split. Additive only: one new table,
-- no foreign keys, no CHECK constraints.
CREATE TABLE `Expense` (
    `id` VARCHAR(191) NOT NULL,
    `periodMonth` VARCHAR(7) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `note` VARCHAR(500) NULL,
    `createdBy` VARCHAR(320) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `Expense_periodMonth_idx`(`periodMonth`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

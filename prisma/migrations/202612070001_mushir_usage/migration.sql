-- Mushir help assistant: daily usage counters for its rate limits.
-- Additive only: one new table, no foreign keys, no change to existing tables.

-- CreateTable
CREATE TABLE `MushirUsage` (
    `id` VARCHAR(191) NOT NULL,
    `principalKey` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,
    `promptTokens` INTEGER NOT NULL DEFAULT 0,
    `completionTokens` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MushirUsage_day_idx`(`day`),
    UNIQUE INDEX `MushirUsage_principalKey_day_key`(`principalKey`, `day`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

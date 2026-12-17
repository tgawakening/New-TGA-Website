-- Additive only: one nullable column, one index, one new table.
-- No foreign keys, no CHECK constraints, nothing dropped or rewritten.

-- The TGA account a Zoom host belongs to, set when that teacher changes their
-- sign-in email, so the teacher keeps their classes and the old email no
-- longer carries the host's access. NULL (every existing row) = matched by
-- email exactly as before.
ALTER TABLE `ZoomHost` ADD COLUMN `userId` VARCHAR(191) NULL;
CREATE INDEX `ZoomHost_userId_idx` ON `ZoomHost`(`userId`);

-- Requested sign-in email changes, confirmed from the new address. The token
-- is stored only as its SHA-256. Rows are kept as the history of changes.
CREATE TABLE `AccountEmailChange` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `oldEmail` VARCHAR(191) NOT NULL,
    `newEmail` VARCHAR(191) NOT NULL,
    `tokenHash` VARCHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `confirmedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AccountEmailChange_tokenHash_key`(`tokenHash`),
    INDEX `AccountEmailChange_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

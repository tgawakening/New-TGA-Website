-- Reviewer assignment: which manager reviews which student's work.
-- Additive only: one new table. No foreign keys, no CHECK constraints, no
-- change to existing tables or data.
-- The Review Lead role needs no schema change: it is a RoleGrant row with role
-- 'REVIEW_LEAD', held by a Manager account. User.role is left untouched.

-- CreateTable
CREATE TABLE `ReviewerAssignment` (
    `id` VARCHAR(191) NOT NULL,
    `studentUserId` VARCHAR(191) NOT NULL,
    `managerUserId` VARCHAR(191) NOT NULL,
    `assignedBy` VARCHAR(191) NOT NULL,
    `assignedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ReviewerAssignment_studentUserId_key`(`studentUserId`),
    INDEX `ReviewerAssignment_managerUserId_idx`(`managerUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

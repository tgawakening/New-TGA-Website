-- Student progress: staff "Reviewed" marks on task submissions.
-- Additive only: one new table. No foreign keys, no CHECK constraints, no
-- change to existing tables or data.

-- CreateTable
CREATE TABLE `LmsSubmissionStaffReview` (
    `id` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(191) NOT NULL,
    `reviewerId` VARCHAR(191) NOT NULL,
    `reviewerName` VARCHAR(190) NOT NULL,
    `reviewerRole` VARCHAR(32) NOT NULL,
    `comment` VARCHAR(1000) NULL,
    `reviewedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LmsSubmissionStaffReview_submissionId_reviewedAt_idx`(`submissionId`, `reviewedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

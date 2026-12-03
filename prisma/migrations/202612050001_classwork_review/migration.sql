-- AlterTable
ALTER TABLE `LmsTask` ADD COLUMN `createdByUserId` VARCHAR(191) NULL,
    ADD COLUMN `dueAt` DATETIME(3) NULL,
    ADD COLUMN `resourceIds` JSON NULL,
    ADD COLUMN `rubricTemplateId` VARCHAR(191) NULL,
    ADD COLUMN `type` VARCHAR(16) NULL;

-- AlterTable
ALTER TABLE `LmsTaskSubmission` ADD COLUMN `feedbackViewedAt` DATETIME(3) NULL,
    ADD COLUMN `releasedAt` DATETIME(3) NULL,
    ADD COLUMN `reviewOutcome` VARCHAR(16) NULL,
    ADD COLUMN `reviewedAt` DATETIME(3) NULL,
    ADD COLUMN `reviewedByUserId` VARCHAR(191) NULL,
    ADD COLUMN `status` VARCHAR(32) NULL;

-- AlterTable
ALTER TABLE `LmsTaskAttachment` ADD COLUMN `pageCount` INTEGER NULL,
    ADD COLUMN `previewError` VARCHAR(64) NULL,
    ADD COLUMN `previewKey` VARCHAR(191) NULL,
    ADD COLUMN `previewStatus` VARCHAR(16) NULL,
    ADD COLUMN `previewUpdatedAt` DATETIME(3) NULL,
    ADD COLUMN `thumbnailKey` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `SubmissionComment` (
    `id` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(191) NOT NULL,
    `authorUserId` VARCHAR(191) NOT NULL,
    `authorRole` VARCHAR(16) NOT NULL,
    `body` TEXT NULL,
    `isPrivate` BOOLEAN NOT NULL DEFAULT false,
    `audioKey` VARCHAR(191) NULL,
    `audioContentType` VARCHAR(64) NULL,
    `audioDurationMs` INTEGER NULL,
    `visibleAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SubmissionComment_submissionId_createdAt_idx`(`submissionId`, `createdAt`),
    INDEX `SubmissionComment_authorUserId_idx`(`authorUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SubmissionAnnotation` (
    `id` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `page` INTEGER NOT NULL,
    `type` VARCHAR(16) NOT NULL,
    `x` DOUBLE NOT NULL,
    `y` DOUBLE NOT NULL,
    `w` DOUBLE NULL,
    `h` DOUBLE NULL,
    `pathData` JSON NULL,
    `body` TEXT NULL,
    `color` VARCHAR(16) NULL,
    `authorUserId` VARCHAR(191) NOT NULL,
    `visibleAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SubmissionAnnotation_submissionId_fileId_idx`(`submissionId`, `fileId`),
    INDEX `SubmissionAnnotation_fileId_idx`(`fileId`),
    INDEX `SubmissionAnnotation_authorUserId_idx`(`authorUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RubricTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(16) NOT NULL,
    `taskId` VARCHAR(191) NULL,
    `name` VARCHAR(191) NOT NULL,
    `levels` JSON NOT NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RubricTemplate_scope_archivedAt_idx`(`scope`, `archivedAt`),
    INDEX `RubricTemplate_taskId_idx`(`taskId`),
    INDEX `RubricTemplate_createdByUserId_idx`(`createdByUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RubricScore` (
    `id` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(191) NOT NULL,
    `rubricTemplateId` VARCHAR(191) NULL,
    `level` INTEGER NOT NULL,
    `scoredByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `RubricScore_submissionId_createdAt_idx`(`submissionId`, `createdAt`),
    INDEX `RubricScore_rubricTemplateId_idx`(`rubricTemplateId`),
    INDEX `RubricScore_scoredByUserId_idx`(`scoredByUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CommentBankItem` (
    `id` VARCHAR(191) NOT NULL,
    `ownerUserId` VARCHAR(191) NULL,
    `body` VARCHAR(500) NOT NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CommentBankItem_ownerUserId_archivedAt_idx`(`ownerUserId`, `archivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RecordingWatch` (
    `id` VARCHAR(191) NOT NULL,
    `studentUserId` VARCHAR(191) NOT NULL,
    `recordingKey` VARCHAR(191) NOT NULL,
    `lastPositionSec` INTEGER NOT NULL DEFAULT 0,
    `watchedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RecordingWatch_recordingKey_idx`(`recordingKey`),
    UNIQUE INDEX `RecordingWatch_studentUserId_recordingKey_key`(`studentUserId`, `recordingKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `LmsTask_createdByUserId_idx` ON `LmsTask`(`createdByUserId`);

-- CreateIndex
CREATE INDEX `LmsTask_rubricTemplateId_idx` ON `LmsTask`(`rubricTemplateId`);

-- CreateIndex
CREATE INDEX `LmsTaskSubmission_status_submittedAt_idx` ON `LmsTaskSubmission`(`status`, `submittedAt`);

-- CreateIndex
CREATE INDEX `LmsTaskSubmission_reviewedByUserId_idx` ON `LmsTaskSubmission`(`reviewedByUserId`);

-- CreateIndex
CREATE INDEX `LmsTaskAttachment_previewStatus_previewUpdatedAt_idx` ON `LmsTaskAttachment`(`previewStatus`, `previewUpdatedAt`);


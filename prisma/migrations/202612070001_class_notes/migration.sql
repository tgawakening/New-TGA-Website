-- Student session notes. ADDITIVE ONLY: two new tables, no foreign keys, no
-- change to any existing table. Ids are scalar columns with indexes; access is
-- enforced in app code (lib/notes/policy).

-- CreateTable
CREATE TABLE `ClassNote` (
    `id` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `studentUserId` VARCHAR(191) NOT NULL,
    `body` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ClassNote_studentUserId_updatedAt_idx`(`studentUserId`, `updatedAt`),
    INDEX `ClassNote_sessionId_updatedAt_idx`(`sessionId`, `updatedAt`),
    UNIQUE INDEX `ClassNote_sessionId_studentUserId_key`(`sessionId`, `studentUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ClassNoteFile` (
    `id` VARCHAR(191) NOT NULL,
    `noteId` VARCHAR(191) NOT NULL,
    `fileKey` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(191) NOT NULL,
    `contentType` VARCHAR(191) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `previewKey` VARCHAR(191) NULL,
    `previewStatus` VARCHAR(16) NULL,
    `thumbnailKey` VARCHAR(191) NULL,
    `pageCount` INTEGER NULL,
    `previewError` VARCHAR(64) NULL,
    `previewUpdatedAt` DATETIME(3) NULL,

    UNIQUE INDEX `ClassNoteFile_fileKey_key`(`fileKey`),
    INDEX `ClassNoteFile_noteId_idx`(`noteId`),
    INDEX `ClassNoteFile_previewStatus_previewUpdatedAt_idx`(`previewStatus`, `previewUpdatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

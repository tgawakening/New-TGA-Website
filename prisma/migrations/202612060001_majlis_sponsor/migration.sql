-- AlterTable
ALTER TABLE `Conversation` ADD COLUMN `createdByPrincipalId` VARCHAR(191) NULL,
    ADD COLUMN `description` VARCHAR(500) NULL,
    ADD COLUMN `kind` VARCHAR(32) NULL,
    ADD COLUMN `slowModeSeconds` INTEGER NULL;

-- AlterTable
ALTER TABLE `ConversationParticipant` ADD COLUMN `mutedUntil` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `Message` ADD COLUMN `originalBody` LONGTEXT NULL,
    ADD COLUMN `parentMessageId` VARCHAR(191) NULL,
    ADD COLUMN `pinnedAt` DATETIME(3) NULL,
    ADD COLUMN `pinnedByPrincipalId` VARCHAR(191) NULL,
    ADD COLUMN `removedAt` DATETIME(3) NULL,
    ADD COLUMN `removedByPrincipalId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `MessageAttachment` ADD COLUMN `pageCount` INTEGER NULL,
    ADD COLUMN `previewError` VARCHAR(64) NULL,
    ADD COLUMN `previewKey` VARCHAR(191) NULL,
    ADD COLUMN `previewStatus` VARCHAR(16) NULL,
    ADD COLUMN `previewUpdatedAt` DATETIME(3) NULL,
    ADD COLUMN `thumbnailKey` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `MemberProfile` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `displayName` VARCHAR(120) NULL,
    `field` VARCHAR(120) NULL,
    `interests` TEXT NULL,
    `bio` TEXT NULL,
    `visibility` VARCHAR(16) NOT NULL DEFAULT 'members',
    `website` VARCHAR(300) NULL,
    `linkedin` VARCHAR(300) NULL,
    `location` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MemberProfile_userId_key`(`userId`),
    INDEX `MemberProfile_field_idx`(`field`),
    INDEX `MemberProfile_visibility_idx`(`visibility`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MessageReaction` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `principalId` VARCHAR(191) NOT NULL,
    `emoji` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MessageReaction_messageId_idx`(`messageId`),
    INDEX `MessageReaction_principalId_idx`(`principalId`),
    UNIQUE INDEX `MessageReaction_messageId_principalId_emoji_key`(`messageId`, `principalId`, `emoji`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MemberRestriction` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `targetUserId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MemberRestriction_targetUserId_idx`(`targetUserId`),
    UNIQUE INDEX `MemberRestriction_userId_targetUserId_kind_key`(`userId`, `targetUserId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ContentReport` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NOT NULL,
    `reporterPrincipalId` VARCHAR(191) NOT NULL,
    `subjectPrincipalId` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(32) NOT NULL,
    `note` TEXT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    `resolvedAt` DATETIME(3) NULL,
    `resolvedByPrincipalId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ContentReport_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `ContentReport_messageId_idx`(`messageId`),
    INDEX `ContentReport_conversationId_idx`(`conversationId`),
    INDEX `ContentReport_reporterPrincipalId_idx`(`reporterPrincipalId`),
    INDEX `ContentReport_subjectPrincipalId_idx`(`subjectPrincipalId`),
    UNIQUE INDEX `ContentReport_messageId_reporterPrincipalId_key`(`messageId`, `reporterPrincipalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModerationAction` (
    `id` VARCHAR(191) NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `reportId` VARCHAR(191) NULL,
    `messageId` VARCHAR(191) NULL,
    `targetPrincipalId` VARCHAR(191) NULL,
    `actorPrincipalId` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(500) NULL,
    `expiresAt` DATETIME(3) NULL,
    `liftedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModerationAction_targetPrincipalId_action_idx`(`targetPrincipalId`, `action`),
    INDEX `ModerationAction_reportId_idx`(`reportId`),
    INDEX `ModerationAction_messageId_idx`(`messageId`),
    INDEX `ModerationAction_actorPrincipalId_idx`(`actorPrincipalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModerationAuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `actorPrincipalId` VARCHAR(191) NULL,
    `actorLabel` VARCHAR(191) NOT NULL,
    `action` VARCHAR(48) NOT NULL,
    `subjectType` VARCHAR(32) NOT NULL,
    `subjectId` VARCHAR(191) NOT NULL,
    `detail` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModerationAuditLog_subjectType_subjectId_idx`(`subjectType`, `subjectId`),
    INDEX `ModerationAuditLog_actorPrincipalId_idx`(`actorPrincipalId`),
    INDEX `ModerationAuditLog_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RoleGrant` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(32) NOT NULL,
    `grantedBy` VARCHAR(191) NOT NULL,
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `revokedBy` VARCHAR(191) NULL,

    INDEX `RoleGrant_userId_role_idx`(`userId`, `role`),
    INDEX `RoleGrant_role_revokedAt_idx`(`role`, `revokedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SponsorLink` (
    `id` VARCHAR(191) NOT NULL,
    `sponsorUserId` VARCHAR(191) NOT NULL,
    `studentUserId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `endedAt` DATETIME(3) NULL,
    `note` VARCHAR(500) NULL,
    `createdBy` VARCHAR(191) NOT NULL,
    `endedBy` VARCHAR(191) NULL,

    INDEX `SponsorLink_sponsorUserId_idx`(`sponsorUserId`),
    INDEX `SponsorLink_studentUserId_idx`(`studentUserId`),
    INDEX `SponsorLink_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Conversation_kind_archivedAt_idx` ON `Conversation`(`kind`, `archivedAt`);

-- CreateIndex
CREATE INDEX `Message_parentMessageId_idx` ON `Message`(`parentMessageId`);

-- CreateIndex
CREATE INDEX `Message_conversationId_pinnedAt_idx` ON `Message`(`conversationId`, `pinnedAt`);

-- CreateIndex
CREATE INDEX `Message_conversationId_updatedAt_idx` ON `Message`(`conversationId`, `updatedAt`);

-- CreateIndex
CREATE INDEX `MessageAttachment_previewStatus_previewUpdatedAt_idx` ON `MessageAttachment`(`previewStatus`, `previewUpdatedAt`);


CREATE TABLE `MessagingPrincipal` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `principalKey` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `MessagingPrincipal_userId_key` (`userId`),
  UNIQUE KEY `MessagingPrincipal_principalKey_key` (`principalKey`),
  CONSTRAINT `MessagingPrincipal_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `User` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Conversation` (
  `id` VARCHAR(191) NOT NULL,
  `type` VARCHAR(32) NOT NULL,
  `title` VARCHAR(191) NULL,
  `contextType` VARCHAR(32) NULL,
  `contextId` VARCHAR(191) NULL,
  `postingPolicy` VARCHAR(32) NOT NULL DEFAULT 'MEMBERS',
  `directKey` VARCHAR(191) NULL,
  `lastSequence` BIGINT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `archivedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Conversation_directKey_key` (`directKey`),
  KEY `Conversation_context_idx` (`contextType`, `contextId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ConversationParticipant` (
  `id` VARCHAR(191) NOT NULL,
  `conversationId` VARCHAR(191) NOT NULL,
  `principalId` VARCHAR(191) NOT NULL,
  `role` VARCHAR(32) NOT NULL,
  `lastReadSequence` BIGINT NOT NULL DEFAULT 0,
  `lastReadAt` DATETIME(3) NULL,
  `joinedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `leftAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `ConversationParticipant_conversation_principal_key`
    (`conversationId`, `principalId`),
  KEY `ConversationParticipant_principal_idx` (`principalId`, `leftAt`),
  CONSTRAINT `ConversationParticipant_conversation_fkey`
    FOREIGN KEY (`conversationId`) REFERENCES `Conversation` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `ConversationParticipant_principal_fkey`
    FOREIGN KEY (`principalId`) REFERENCES `MessagingPrincipal` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MessageBroadcast` (
  `id` VARCHAR(191) NOT NULL,
  `senderPrincipalId` VARCHAR(191) NOT NULL,
  `requestKey` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `cohortId` VARCHAR(191) NOT NULL,
  `taskId` VARCHAR(191) NULL,
  `body` LONGTEXT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `MessageBroadcast_sender_request_key`
    (`senderPrincipalId`, `requestKey`),
  KEY `MessageBroadcast_task_created_idx` (`taskId`, `createdAt`),
  CONSTRAINT `MessageBroadcast_sender_fkey`
    FOREIGN KEY (`senderPrincipalId`) REFERENCES `MessagingPrincipal` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Message` (
  `id` VARCHAR(191) NOT NULL,
  `conversationId` VARCHAR(191) NOT NULL,
  `senderPrincipalId` VARCHAR(191) NOT NULL,
  `sequence` BIGINT NOT NULL,
  `clientMessageId` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(32) NOT NULL DEFAULT 'TEXT',
  `body` LONGTEXT NOT NULL,
  `broadcastId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `editedAt` DATETIME(3) NULL,
  `deletedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Message_conversation_sequence_key`
    (`conversationId`, `sequence`),
  UNIQUE KEY `Message_sender_client_key`
    (`senderPrincipalId`, `clientMessageId`),
  UNIQUE KEY `Message_broadcast_conversation_key`
    (`broadcastId`, `conversationId`),
  KEY `Message_conversation_created_idx` (`conversationId`, `createdAt`),
  CONSTRAINT `Message_conversation_fkey`
    FOREIGN KEY (`conversationId`) REFERENCES `Conversation` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Message_sender_fkey`
    FOREIGN KEY (`senderPrincipalId`) REFERENCES `MessagingPrincipal` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Message_broadcast_fkey`
    FOREIGN KEY (`broadcastId`) REFERENCES `MessageBroadcast` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MessageAttachment` (
  `id` VARCHAR(191) NOT NULL,
  `messageId` VARCHAR(191) NULL,
  `uploaderPrincipalId` VARCHAR(191) NOT NULL,
  `storageKey` VARCHAR(191) NOT NULL,
  `filename` VARCHAR(255) NOT NULL,
  `contentType` VARCHAR(191) NOT NULL,
  `sizeBytes` BIGINT NOT NULL,
  `state` VARCHAR(32) NOT NULL,
  `expiresAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `MessageAttachment_storageKey_key` (`storageKey`),
  KEY `MessageAttachment_message_idx` (`messageId`),
  KEY `MessageAttachment_cleanup_idx` (`state`, `expiresAt`),
  CONSTRAINT `MessageAttachment_message_fkey`
    FOREIGN KEY (`messageId`) REFERENCES `Message` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `MessageAttachment_uploader_fkey`
    FOREIGN KEY (`uploaderPrincipalId`) REFERENCES `MessagingPrincipal` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MessageDelivery` (
  `id` VARCHAR(191) NOT NULL,
  `messageId` VARCHAR(191) NOT NULL,
  `recipientPrincipalId` VARCHAR(191) NOT NULL,
  `notificationId` VARCHAR(191) NULL,
  `state` VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  `attempts` INT NOT NULL DEFAULT 0,
  `lockedUntil` DATETIME(3) NULL,
  `completedAt` DATETIME(3) NULL,
  `lastError` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `MessageDelivery_message_recipient_key`
    (`messageId`, `recipientPrincipalId`),
  UNIQUE KEY `MessageDelivery_notificationId_key` (`notificationId`),
  KEY `MessageDelivery_queue_idx` (`state`, `lockedUntil`),
  CONSTRAINT `MessageDelivery_message_fkey`
    FOREIGN KEY (`messageId`) REFERENCES `Message` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `MessageDelivery_recipient_fkey`
    FOREIGN KEY (`recipientPrincipalId`) REFERENCES `MessagingPrincipal` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `MessageDelivery_notification_fkey`
    FOREIGN KEY (`notificationId`) REFERENCES `LmsNotification` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

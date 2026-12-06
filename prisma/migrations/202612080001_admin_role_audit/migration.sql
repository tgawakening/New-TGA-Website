-- Additive only: two nullable columns and two indexes on the existing
-- append-only ModerationAuditLog. No FK, no CHECK, no enum change, no data touched.
ALTER TABLE `ModerationAuditLog`
  ADD COLUMN `actorEmail` VARCHAR(320) NULL,
  ADD COLUMN `actorRole`  VARCHAR(32)  NULL;

CREATE INDEX `ModerationAuditLog_actorRole_createdAt_idx` ON `ModerationAuditLog`(`actorRole`, `createdAt`);
CREATE INDEX `ModerationAuditLog_action_createdAt_idx`    ON `ModerationAuditLog`(`action`, `createdAt`);

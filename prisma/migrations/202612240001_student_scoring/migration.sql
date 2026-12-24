-- Student scoring, phase 1.
-- Additive only: three new columns, all nullable or defaulted. No drops, no
-- foreign keys, no CHECK constraints.

-- AlterTable
ALTER TABLE `LmsTask` ADD COLUMN `scoreType` ENUM('NOTES', 'CLASS_TASK', 'WEEKLY', 'MONTHLY') NOT NULL DEFAULT 'CLASS_TASK';

-- AlterTable
ALTER TABLE `LmsSubmissionStaffReview` ADD COLUMN `qualityScore` INTEGER NULL,
    ADD COLUMN `scoreNote` VARCHAR(300) NULL;

-- Existing tasks already marked "Notes" start on the Notes weight. Writes the
-- new column only.
UPDATE `LmsTask` SET `scoreType` = 'NOTES' WHERE `type` = 'notes';

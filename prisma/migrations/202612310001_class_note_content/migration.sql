-- Additive: the formatted text of a student's class note. Nullable, so every
-- existing note keeps showing from `body`.
ALTER TABLE `ClassNote` ADD COLUMN `content` JSON NULL;

-- Which account an expense was deducted from: STRIPE, MANUAL (bank transfer,
-- JazzCash, EasyPaisa) or OTHER. Additive only: one column with a default, so
-- every existing expense becomes OTHER until staff edit it on the Finance page.
-- No foreign keys, no CHECK constraints.

-- AlterTable
ALTER TABLE `Expense` ADD COLUMN `account` ENUM('STRIPE', 'MANUAL', 'OTHER') NOT NULL DEFAULT 'OTHER';

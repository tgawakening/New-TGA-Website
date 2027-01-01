-- What an expense is: OPERATING (software, payment fees, running costs) or
-- TEACHER_PAY. Additive only: one column with a default, so every existing
-- expense becomes OPERATING and staff re-tag teacher pay by hand on the
-- Finance page. No foreign keys, no CHECK constraints.

-- AlterTable
ALTER TABLE `Expense` ADD COLUMN `category` VARCHAR(32) NOT NULL DEFAULT 'OPERATING';

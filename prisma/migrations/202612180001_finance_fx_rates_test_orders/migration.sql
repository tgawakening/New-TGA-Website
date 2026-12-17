-- Finance reporting (read-only). Additive only: one new column with a default,
-- one new table, no foreign keys, no CHECK constraints.

-- Test orders are left out of every finance figure.
ALTER TABLE `SirahOrder` ADD COLUMN `isTest` BOOLEAN NOT NULL DEFAULT false;

-- Units of each currency per GBP 1, editable later from the admin panel.
CREATE TABLE `FxRate` (
    `currency` VARCHAR(3) NOT NULL,
    `perGbp` DECIMAL(14, 6) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`currency`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT IGNORE INTO `FxRate` (`currency`, `perGbp`) VALUES
    ('GBP', 1),
    ('PKR', 370),
    ('INR', 106),
    ('USD', 1.27),
    ('EUR', 1.17),
    ('SEK', 13.3),
    ('CAD', 1.73),
    ('SAR', 4.76);

-- Flag the known test account's orders ("TGA Test Student"). Matched by the
-- account's name, never by a hard-coded id; no other row is touched.
UPDATE `SirahOrder` AS o
  INNER JOIN `User` AS u ON u.`id` = o.`userId`
  SET o.`isTest` = true
  WHERE u.`fullName` LIKE 'TGA Test%';

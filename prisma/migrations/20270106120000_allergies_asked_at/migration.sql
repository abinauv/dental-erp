-- When somebody last asked the patient about allergies. `hasAllergies` starts as
-- false, so without this date "no allergies" and "never asked" look the same.
-- Existing records have no date and therefore show as "not recorded" until asked.
ALTER TABLE `MedicalHistory` ADD COLUMN `allergiesAskedAt` DATETIME(3) NULL;

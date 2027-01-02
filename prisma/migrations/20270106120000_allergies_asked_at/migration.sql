-- When somebody last asked the patient about allergies. `hasAllergies` starts as
-- false, so without this date "no allergies" and "never asked" look the same.
-- Existing records have no date and therefore show as "not recorded" until asked.
ALTER TABLE `MedicalHistory` ADD COLUMN `allergiesAskedAt` DATETIME(3) NULL;

-- The AI summaries of patients were written before that difference was known and
-- may say "no allergies". They are only kept to save time: the next visit to the
-- patient's page writes a new one.
UPDATE `Patient` SET `aiSummary` = NULL, `aiSummaryAt` = NULL WHERE `aiSummaryAt` IS NOT NULL;

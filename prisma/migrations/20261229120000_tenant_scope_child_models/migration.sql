-- P1 tenant isolation: add hospitalId to the 13 tenant-less child models.
--
-- Take a backup before deploying this migration (e.g. `scripts/backup.sh` or
-- `mysqldump --single-transaction`). The migration is additive: it adds a
-- nullable column, backfills it from each row's parent, then enforces NOT NULL
-- plus a foreign key and compound tenant indexes.
--
-- Rollback: drop the added foreign keys/indexes/columns (see
-- docs/security-sprint-1a-implementation-log.md) or restore the backup.

-- 1. Add nullable columns.
ALTER TABLE `MedicalHistory` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `AppointmentReminder` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `TreatmentPlanItem` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `PrescriptionMedication` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `InvoiceItem` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `SupplierItem` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `PurchaseOrderItem` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `LabOrderHistory` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `LabOrderDocument` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `PaymentPlanSchedule` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `DeviceDataLog` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `SurveyResponse` ADD COLUMN `hospitalId` VARCHAR(191) NULL;
ALTER TABLE `PatientCommunicationPreference` ADD COLUMN `hospitalId` VARCHAR(191) NULL;

-- PatientCommunicationPreference historically had no foreign key to Patient.
-- Rows pointing at a deleted/non-existent patient cannot be assigned to any
-- tenant and would block the NOT NULL constraint. Remove only those orphans.
DELETE pcp
FROM `PatientCommunicationPreference` pcp
LEFT JOIN `Patient` p ON p.id = pcp.patientId
WHERE p.id IS NULL;

-- 2. Backfill from each row's parent record.
UPDATE `MedicalHistory` child
JOIN `Patient` parent ON parent.id = child.patientId
SET child.hospitalId = parent.hospitalId;

UPDATE `AppointmentReminder` child
JOIN `Appointment` parent ON parent.id = child.appointmentId
SET child.hospitalId = parent.hospitalId;

UPDATE `TreatmentPlanItem` child
JOIN `TreatmentPlan` parent ON parent.id = child.treatmentPlanId
SET child.hospitalId = parent.hospitalId;

UPDATE `PrescriptionMedication` child
JOIN `Prescription` parent ON parent.id = child.prescriptionId
SET child.hospitalId = parent.hospitalId;

UPDATE `InvoiceItem` child
JOIN `Invoice` parent ON parent.id = child.invoiceId
SET child.hospitalId = parent.hospitalId;

UPDATE `SupplierItem` child
JOIN `Supplier` parent ON parent.id = child.supplierId
SET child.hospitalId = parent.hospitalId;

UPDATE `PurchaseOrderItem` child
JOIN `PurchaseOrder` parent ON parent.id = child.purchaseOrderId
SET child.hospitalId = parent.hospitalId;

UPDATE `LabOrderHistory` child
JOIN `LabOrder` parent ON parent.id = child.labOrderId
SET child.hospitalId = parent.hospitalId;

UPDATE `LabOrderDocument` child
JOIN `LabOrder` parent ON parent.id = child.labOrderId
SET child.hospitalId = parent.hospitalId;

UPDATE `PaymentPlanSchedule` child
JOIN `PaymentPlan` parent ON parent.id = child.planId
SET child.hospitalId = parent.hospitalId;

UPDATE `DeviceDataLog` child
JOIN `Device` parent ON parent.id = child.deviceId
SET child.hospitalId = parent.hospitalId;

UPDATE `SurveyResponse` child
JOIN `Survey` parent ON parent.id = child.surveyId
SET child.hospitalId = parent.hospitalId;

UPDATE `PatientCommunicationPreference` child
JOIN `Patient` parent ON parent.id = child.patientId
SET child.hospitalId = parent.hospitalId;

-- 3. Enforce NOT NULL.
ALTER TABLE `MedicalHistory` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `AppointmentReminder` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `TreatmentPlanItem` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `PrescriptionMedication` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `InvoiceItem` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `SupplierItem` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `PurchaseOrderItem` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `LabOrderHistory` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `LabOrderDocument` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `PaymentPlanSchedule` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `DeviceDataLog` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `SurveyResponse` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;
ALTER TABLE `PatientCommunicationPreference` MODIFY COLUMN `hospitalId` VARCHAR(191) NOT NULL;

-- 4. Add compound (hospitalId + parentId) tenant indexes.
CREATE INDEX `MedicalHistory_hospitalId_patientId_idx` ON `MedicalHistory`(`hospitalId`, `patientId`);
CREATE INDEX `AppointmentReminder_hospitalId_appointmentId_idx` ON `AppointmentReminder`(`hospitalId`, `appointmentId`);
CREATE INDEX `TreatmentPlanItem_hospitalId_treatmentPlanId_idx` ON `TreatmentPlanItem`(`hospitalId`, `treatmentPlanId`);
CREATE INDEX `PrescriptionMedication_hospitalId_prescriptionId_idx` ON `PrescriptionMedication`(`hospitalId`, `prescriptionId`);
CREATE INDEX `InvoiceItem_hospitalId_invoiceId_idx` ON `InvoiceItem`(`hospitalId`, `invoiceId`);
CREATE INDEX `SupplierItem_hospitalId_supplierId_idx` ON `SupplierItem`(`hospitalId`, `supplierId`);
CREATE INDEX `PurchaseOrderItem_hospitalId_purchaseOrderId_idx` ON `PurchaseOrderItem`(`hospitalId`, `purchaseOrderId`);
CREATE INDEX `LabOrderHistory_hospitalId_labOrderId_idx` ON `LabOrderHistory`(`hospitalId`, `labOrderId`);
CREATE INDEX `LabOrderDocument_hospitalId_labOrderId_idx` ON `LabOrderDocument`(`hospitalId`, `labOrderId`);
CREATE INDEX `PaymentPlanSchedule_hospitalId_planId_idx` ON `PaymentPlanSchedule`(`hospitalId`, `planId`);
CREATE INDEX `DeviceDataLog_hospitalId_deviceId_idx` ON `DeviceDataLog`(`hospitalId`, `deviceId`);
CREATE INDEX `SurveyResponse_hospitalId_surveyId_idx` ON `SurveyResponse`(`hospitalId`, `surveyId`);
CREATE INDEX `PatientCommunicationPreference_hospitalId_patientId_idx` ON `PatientCommunicationPreference`(`hospitalId`, `patientId`);

-- 5. Add Hospital foreign keys.
ALTER TABLE `MedicalHistory` ADD CONSTRAINT `MedicalHistory_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `AppointmentReminder` ADD CONSTRAINT `AppointmentReminder_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `TreatmentPlanItem` ADD CONSTRAINT `TreatmentPlanItem_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `PrescriptionMedication` ADD CONSTRAINT `PrescriptionMedication_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `InvoiceItem` ADD CONSTRAINT `InvoiceItem_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SupplierItem` ADD CONSTRAINT `SupplierItem_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `PurchaseOrderItem` ADD CONSTRAINT `PurchaseOrderItem_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `LabOrderHistory` ADD CONSTRAINT `LabOrderHistory_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `LabOrderDocument` ADD CONSTRAINT `LabOrderDocument_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `PaymentPlanSchedule` ADD CONSTRAINT `PaymentPlanSchedule_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `DeviceDataLog` ADD CONSTRAINT `DeviceDataLog_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SurveyResponse` ADD CONSTRAINT `SurveyResponse_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `PatientCommunicationPreference` ADD CONSTRAINT `PatientCommunicationPreference_hospitalId_fkey` FOREIGN KEY (`hospitalId`) REFERENCES `Hospital`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

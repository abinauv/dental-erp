-- Indexes for clinics with years of records. The lists and the dashboard sort
-- and sum by clinic and date; without these, MySQL read every record of the
-- clinic each time.
--
-- Only adds indexes: no data changes. MySQL builds them while the tables stay
-- readable and writable (about a second per 100,000 records).

-- CreateIndex
CREATE INDEX `Patient_hospitalId_isActive_createdAt_idx` ON `Patient`(`hospitalId`, `isActive`, `createdAt`);

-- CreateIndex
CREATE INDEX `Appointment_hospitalId_scheduledDate_scheduledTime_status_idx` ON `Appointment`(`hospitalId`, `scheduledDate`, `scheduledTime`, `status`);

-- CreateIndex
CREATE INDEX `Treatment_hospitalId_createdAt_idx` ON `Treatment`(`hospitalId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Prescription_hospitalId_createdAt_idx` ON `Prescription`(`hospitalId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Invoice_hospitalId_createdAt_idx` ON `Invoice`(`hospitalId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Payment_hospitalId_status_createdAt_amount_idx` ON `Payment`(`hospitalId`, `status`, `createdAt`, `amount`);

-- CreateIndex
CREATE INDEX `SMSLog_hospitalId_createdAt_idx` ON `SMSLog`(`hospitalId`, `createdAt`);

-- CreateIndex
CREATE INDEX `EmailLog_hospitalId_createdAt_idx` ON `EmailLog`(`hospitalId`, `createdAt`);

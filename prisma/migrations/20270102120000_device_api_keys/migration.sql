-- Devices send a key of their own with each reading (POST /api/devices/data).
-- Only its SHA-256 hash is stored. Existing devices have none until an admin
-- creates one on the Devices page.
ALTER TABLE `Device` ADD COLUMN `apiKeyHash` CHAR(64) NULL,
    ADD UNIQUE INDEX `Device_apiKeyHash_key`(`apiKeyHash`);

-- The Razorpay webhook secret is now stored encrypted, which makes it longer.
ALTER TABLE `PaymentGatewayConfig` MODIFY `webhookSecret` TEXT NULL;

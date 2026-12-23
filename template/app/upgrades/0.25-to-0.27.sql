-- Existing 0.25 databases only. Apply as one reviewed Prisma migration.
BEGIN;
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "currentPeriodEnd" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "subscriptionStatus" = 'active', "cancelAtPeriodEnd" = true
  WHERE "subscriptionStatus" = 'cancel_at_period_end';
UPDATE "User" SET "subscriptionStatus" = 'canceled'
  WHERE "subscriptionStatus" = 'deleted';
CREATE TABLE IF NOT EXISTS "ProcessedWebhookEvent" (
  id TEXT PRIMARY KEY,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paymentProcessorEventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProcessedWebhookEvent_paymentProcessorEventId_key"
  ON "ProcessedWebhookEvent" ("paymentProcessorEventId");
COMMIT;

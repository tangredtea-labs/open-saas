import type { PrismaClient } from "@prisma/client";

interface WebhookEventIdentity {
  paymentProcessorEventId: string;
  eventType: string;
}

// Keep the unique claim and all balance mutations in the same transaction.
// A concurrent delivery waits for commit (skip) or rollback (take over).
// Do not perform network calls here: subscription refresh is independently repeatable.
export async function processWebhookEventOnce(
  db: PrismaClient,
  event: WebhookEventIdentity,
  applyPayment: (user: PrismaClient["user"]) => Promise<void>,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.processedWebhookEvent.createMany({
      data: [event],
      skipDuplicates: true,
    });
    if (count) await applyPayment(tx.user);
  });
}

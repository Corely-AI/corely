import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { Prisma } from "@prisma/client";
import type { CoachingPaymentProviderEventRecord } from "../../domain/coaching.types";

@Injectable()
export class CoachingBookingPaymentStore {
  constructor(private readonly prisma: PrismaService) {}

  async recordBookingCheckoutSession(
    tenantId: string,
    paymentId: string,
    checkout: { checkoutSessionId: string; checkoutUrl: string },
    tx?: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).coachingPayment.updateMany({
      where: { id: paymentId, tenantId, status: "pending", providerCheckoutSessionId: null },
      data: {
        providerCheckoutSessionId: checkout.checkoutSessionId,
        providerCheckoutUrl: checkout.checkoutUrl,
      },
    });
  }

  async claimBookingPaymentCapture(tenantId: string, paymentId: string, tx: TransactionContext) {
    const result = await getPrismaClient(this.prisma, tx).coachingPayment.updateMany({
      where: { id: paymentId, tenantId, status: { in: ["pending", "failed"] } },
      data: { updatedAt: new Date() },
    });
    return result.count === 1;
  }

  async recordProviderEvent(
    event: CoachingPaymentProviderEventRecord,
    transaction: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, transaction);
    const result = await client.coachingPaymentProviderEvent.createMany({
      data: [
        {
          id: event.id,
          tenantId: event.tenantId,
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          engagementId: event.engagementId,
          paymentId: event.paymentId,
          payloadJson: event.payload as Prisma.InputJsonValue,
          processedAt: event.processedAt,
          createdAt: event.createdAt,
        },
      ],
      skipDuplicates: true,
    });
    return result.count === 1;
  }
}

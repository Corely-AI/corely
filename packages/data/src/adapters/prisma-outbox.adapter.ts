import { Injectable } from "@nestjs/common";
import { type OutboxEventEnvelope, type OutboxPort, type TransactionContext } from "@corely/kernel";
import { PrismaService } from "../prisma/prisma.service";
import { getPrismaClient } from "../uow/prisma-unit-of-work.adapter";
import { deferOutboxDispatch } from "../uow/outbox-after-commit";
import { scheduleOutboxDispatch } from "../outbox-dispatch-scheduler";

/**
 * Prisma implementation of OutboxPort.
 * Supports both transactional and non-transactional operations.
 */
@Injectable()
export class PrismaOutboxAdapter implements OutboxPort {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(event: OutboxEventEnvelope, tx?: TransactionContext): Promise<void> {
    const client = getPrismaClient(this.prisma, tx);

    await client.outboxEvent.create({
      data: {
        tenantId: event.tenantId,
        eventType: event.eventType,
        payloadJson: JSON.stringify(event.payload ?? {}),
        correlationId: event.correlationId ?? null,
        availableAt: event.availableAt ?? new Date(),
      },
    });

    const input = {
      runAt: event.availableAt,
      outboxOnly: event.dispatch === "outbox-only",
    };
    if (tx && deferOutboxDispatch(tx, input)) {
      return;
    }
    if (input.outboxOnly) {
      if (!tx) {
        await scheduleOutboxDispatch(input);
      }
    } else {
      void scheduleOutboxDispatch(input);
    }
  }
}

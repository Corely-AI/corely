import { PaymentBatchHandoffDeliveredSchema } from "@corely/contracts";
import { Inject, Injectable } from "@nestjs/common";
import { UNIT_OF_WORK, type UnitOfWorkPort } from "@corely/kernel";
import { PaymentReconciliationStore } from "../infrastructure/payment-reconciliation.store";

class InvalidPaymentHandoff extends Error {
  readonly permanent = true;
}

@Injectable()
export class PaymentBatchHandoffDeliveredHandler {
  readonly eventType = "finance.payment-batch.handoff-delivered";

  constructor(
    private readonly store: PaymentReconciliationStore,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {}

  async handle(event: { tenantId: string; eventType: string; payload: unknown }) {
    const parsed = PaymentBatchHandoffDeliveredSchema.safeParse(event.payload);
    if (!event.tenantId || event.eventType !== this.eventType || !parsed.success) {
      throw new InvalidPaymentHandoff("Invalid payment handoff delivery event");
    }
    const data = parsed.data;
    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.store.lockDelivery(event.tenantId, data, tx);
      const existing = await this.store.delivery(
        event.tenantId,
        data.workspaceId,
        data.batchId,
        data.version,
        tx
      );
      if (!existing || Date.parse(data.deliveredAt) < Date.parse(existing.deliveredAt)) {
        await this.store.saveDelivery(event.tenantId, data, tx);
      }
    });
  }
}

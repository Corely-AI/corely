import type { PaymentBatchHandoffDelivery, PaymentBatchHandoffReview } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";

export const CLI_PAYMENT_HANDOFF_READER = Symbol("CLI_PAYMENT_HANDOFF_READER");

export interface CliPaymentHandoffReader {
  read(
    batchId: string,
    version: number,
    context: UseCaseContext
  ): Promise<{
    review: { status: PaymentBatchHandoffReview["status"] | "NONE" };
    delivery: {
      status: PaymentBatchHandoffDelivery["status"] | "NONE";
      deliveredAt: string | null;
    };
  } | null>;
}

import type { CliPaymentBatchDetailSchema } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import type { z } from "zod";

type View = z.infer<typeof CliPaymentBatchDetailSchema>;

export { CLI_PAYMENT_HANDOFF_READER } from "./cli-payment-handoff-reader.token";

/** Optional native approval/handoff read. The caller has already authorized the same batch. */
export interface CliPaymentHandoffReader {
  read(
    batchId: string,
    version: number,
    ctx: UseCaseContext
  ): Promise<{
    review: View["review"];
    delivery: View["delivery"];
  } | null>;
}

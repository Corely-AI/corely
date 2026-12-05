import { z } from "zod";
import { VendorBillDtoSchema } from "./vendor-bill.types";
import { localDateSchema } from "../shared/local-date.schema";

/**
 * Correction of a recorded bill payment on a statutory ledger: Purchasing reverses the payment
 * journal on `reversalDate` (default: today), keeps the payment on record as reversed and restores
 * the bill balance. The reason becomes the reversal memo.
 */
export const ReverseBillPaymentInputSchema = z.object({
  vendorBillId: z.string(),
  paymentId: z.string(),
  reason: z.string().trim().min(1).max(300),
  reversalDate: localDateSchema.optional(),
  idempotencyKey: z.string().optional(),
});

export const ReverseBillPaymentOutputSchema = z.object({
  vendorBill: VendorBillDtoSchema,
});

export type ReverseBillPaymentInput = z.infer<typeof ReverseBillPaymentInputSchema>;
export type ReverseBillPaymentOutput = z.infer<typeof ReverseBillPaymentOutputSchema>;

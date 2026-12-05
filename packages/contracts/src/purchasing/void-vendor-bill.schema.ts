import { z } from "zod";
import { VendorBillDtoSchema } from "./vendor-bill.types";
import { localDateSchema } from "../shared/local-date.schema";

export const VoidVendorBillInputSchema = z.object({
  vendorBillId: z.string(),
  idempotencyKey: z.string().optional(),
  /**
   * Correction of a posted, unpaid bill on a statutory ledger: the bill journal is reversed on
   * this date (default: today) and the reason becomes the reversal memo.
   */
  reversalDate: localDateSchema.optional(),
  reason: z.string().trim().min(1).max(300).optional(),
});

export const VoidVendorBillOutputSchema = z.object({
  vendorBill: VendorBillDtoSchema,
});

export type VoidVendorBillInput = z.infer<typeof VoidVendorBillInputSchema>;
export type VoidVendorBillOutput = z.infer<typeof VoidVendorBillOutputSchema>;

import { z } from "zod";

export const VENDOR_BILL_ORIGINAL_MAX_BYTES = 10 * 1024 * 1024;
export const VendorBillUploadKeySchema = z.string().regex(/^[a-f0-9]{64}$/);
export const FinanceCliBillUploadResultSchema = z.object({
  id: z.string().min(1),
});

import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { VendorBillStatusSchema } from "./vendor-bill.types";

export const MAX_VENDOR_BILLS_PER_EXPORT = 5;
export const VendorBillExportIdSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const PrepareVendorBillExportSchema = z.object({
  billIds: z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_VENDOR_BILLS_PER_EXPORT),
});

export const VendorBillExportRowSchema = z.object({
  rowId: VendorBillExportIdSchema,
  sourceDigest: VendorBillExportIdSchema,
  replacesRowId: VendorBillExportIdSchema.nullable(),
  replacesBatchId: VendorBillExportIdSchema.nullable(),
  billId: z.string(),
  supplierId: z.string(),
  billNumber: z.string().nullable(),
  billDate: localDateSchema.nullable(),
  dueDate: localDateSchema.nullable(),
  currency: z.string(),
  amountScale: z.union([z.literal(0), z.literal(2)]),
  status: VendorBillStatusSchema,
  originalName: z.string(),
  revision: utcInstantSchema,
  accounted: z.boolean(),
  originalMinor: z.number().int().safe(),
  liabilityMinor: z.number().int().safe(),
  settledMinor: z.number().int().safe(),
  dueMinor: z.number().int().safe(),
  liabilityChangeMinor: z.number().int().safe(),
});

export const VendorBillExportBatchSchema = z.object({
  formatVersion: z.literal(1),
  id: VendorBillExportIdSchema,
  workspaceId: z.string(),
  preparedBy: z.string(),
  preparedAt: utcInstantSchema,
  rows: z.array(VendorBillExportRowSchema),
  skipped: z.array(
    z.object({
      billId: z.string(),
      reason: z.enum(["UNAVAILABLE", "INCOMPLETE", "ORIGINAL_REQUIRED", "ALREADY_EXPORTED"]),
      batchId: VendorBillExportIdSchema.optional(),
    })
  ),
});

export const VendorBillExportBatchesSchema = z.object({
  items: z.array(VendorBillExportBatchSchema),
});

export type VendorBillExportBatch = z.infer<typeof VendorBillExportBatchSchema>;
export type VendorBillExportRow = z.infer<typeof VendorBillExportRowSchema>;

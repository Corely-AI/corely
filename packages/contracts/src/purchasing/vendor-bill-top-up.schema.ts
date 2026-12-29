import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";

export const VendorBillPurposeSchema = z.enum(["INVOICE", "BALANCE_TOP_UP"]);
const version = z.number().int().nonnegative();
const commandId = z.string().uuid();
const notes = z.string().trim().min(1).max(500);
const reference = z.string().trim().min(1).max(140);
const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const currency = z.string().regex(/^[A-Z]{3}$/);
const scale = z.number().int().min(0).max(3);

export const SupplierBillPurposeDefaultSchema = z.object({
  purpose: VendorBillPurposeSchema,
  expectedVersion: version,
  commandId,
});

export const ConfirmVendorBillPurposeSchema = z.discriminatedUnion("purpose", [
  z.object({ purpose: z.literal("INVOICE"), reason: notes, expectedVersion: version, commandId }),
  z.object({
    purpose: z.literal("BALANCE_TOP_UP"),
    sourceReference: reference,
    supportingEvidence: notes,
    expectedVersion: version,
    commandId,
  }),
]);

export const SupplierCreditCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("RECORD"),
    creditDate: localDateSchema,
    amountMinor: amount,
    amountScale: scale,
    currency,
    externalReference: reference,
    supportingEvidence: notes,
    expectedVersion: version,
    commandId,
  }),
  z.object({
    action: z.literal("REVERSE"),
    creditId: z.string().uuid(),
    reason: notes,
    expectedVersion: version,
    commandId,
  }),
]);

export const SupplierCreditEntrySchema = z.object({
  id: z.string().uuid(),
  creditDate: localDateSchema,
  amountMinor: amount,
  amountScale: scale,
  currency,
  externalReference: reference,
  supportingEvidence: notes,
  recordedBy: z.string(),
  recordedAt: utcInstantSchema,
  reversal: z.object({ reason: notes, actorId: z.string(), at: utcInstantSchema }).nullable(),
});

export const VendorBillTopUpViewSchema = z.object({
  version,
  purpose: VendorBillPurposeSchema.nullable(),
  suggestedPurpose: VendorBillPurposeSchema,
  supplierDefaultVersion: version,
  confirmationCurrent: z.boolean(),
  sourceReference: reference.nullable(),
  supportingEvidence: notes.nullable(),
  totalMinor: z.number().int().safe(),
  paidMinor: z.number().int().safe(),
  currency: currency.nullable(),
  amountScale: scale,
  creditStatus: z.enum(["UNRECORDED", "PARTIAL", "MATCHED", "MISMATCHED", "REVERSED"]),
  matchingCreditMinor: z.number().int().safe().nonnegative(),
  followUpCredit: z.boolean(),
  credits: z.array(SupplierCreditEntrySchema),
});

export type VendorBillPurpose = z.infer<typeof VendorBillPurposeSchema>;
export type SupplierBillPurposeDefaultInput = z.infer<typeof SupplierBillPurposeDefaultSchema>;
export type ConfirmVendorBillPurposeInput = z.infer<typeof ConfirmVendorBillPurposeSchema>;
export type SupplierCreditCommand = z.infer<typeof SupplierCreditCommandSchema>;
export type SupplierCreditEntry = z.infer<typeof SupplierCreditEntrySchema>;
export type VendorBillTopUpView = z.infer<typeof VendorBillTopUpViewSchema>;

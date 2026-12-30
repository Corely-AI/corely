import { z } from "zod";
import {
  SupplierCreditEntrySchema,
  VendorBillPurposeSchema,
  type VendorBillTopUpView,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type SupplierTopUpScope = { tenantId: string; workspaceId: string };
export type SupplierTopUpActor = SupplierTopUpScope & { userId: string; canManage?: boolean };
export const topUpPurposeDefaultSchema = z.object({
  version: z.number().int().positive(),
  purpose: VendorBillPurposeSchema,
  commandId: z.string().uuid(),
  inputFingerprint: z.string(),
});
export type TopUpPurposeDefault = z.infer<typeof topUpPurposeDefaultSchema>;
export const topUpRecordSchema = z.object({
  version: z.number().int().nonnegative(),
  purpose: VendorBillPurposeSchema.nullable(),
  confirmedBasis: z.string().nullable(),
  sourceReference: z.string().nullable(),
  supplierPartyId: z.string().nullable(),
  supportingEvidence: z.string().nullable(),
  credits: z.array(SupplierCreditEntrySchema),
});
export type TopUpRecord = z.infer<typeof topUpRecordSchema>;

export abstract class SupplierTopUpStore {
  abstract lock(scope: SupplierTopUpScope, tx: TransactionContext): Promise<void>;
  abstract supplierDefault(
    scope: SupplierTopUpScope,
    supplierId: string,
    tx?: TransactionContext
  ): Promise<TopUpPurposeDefault | null>;
  abstract saveDefault(
    scope: SupplierTopUpScope,
    supplierId: string,
    record: TopUpPurposeDefault,
    tx: TransactionContext
  ): Promise<void>;
  abstract getBill(
    scope: SupplierTopUpScope,
    billId: string,
    tx?: TransactionContext
  ): Promise<TopUpRecord | null>;
  abstract saveBill(
    scope: SupplierTopUpScope,
    billId: string,
    record: TopUpRecord,
    tx: TransactionContext
  ): Promise<void>;
  abstract referenceOwner(
    scope: SupplierTopUpScope,
    supplierId: string,
    kind: "bill" | "credit",
    reference: string,
    tx: TransactionContext
  ): Promise<string | null>;
  abstract saveReferenceOwner(
    scope: SupplierTopUpScope,
    supplierId: string,
    kind: "bill" | "credit",
    reference: string,
    billId: string | null,
    tx: TransactionContext
  ): Promise<void>;
  abstract getReceipt(
    scope: SupplierTopUpScope,
    billId: string,
    commandId: string,
    tx: TransactionContext
  ): Promise<{ fingerprint: string; result: VendorBillTopUpView } | null>;
  abstract saveReceipt(
    scope: SupplierTopUpScope,
    billId: string,
    commandId: string,
    receipt: { fingerprint: string; result: VendorBillTopUpView },
    tx: TransactionContext
  ): Promise<void>;
}

import { z } from "zod";
import { PurchaseOrderScheduleSchema } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type PurchaseScheduleScope = { tenantId: string; workspaceId: string };
export type PurchaseScheduleActor = PurchaseScheduleScope & { userId: string };

export const recurringOrderRecordSchema = PurchaseOrderScheduleSchema.extend({
  authorizedBy: z.string().min(1),
  reminderRevision: z.number().int().positive(),
  finalPeriodGenerated: z.boolean().optional(),
  generationExhausted: z.boolean().optional(),
  commandId: z.string().uuid(),
});
export type RecurringOrderRecord = z.infer<typeof recurringOrderRecordSchema>;

export const recurringOrderPeriodSchema = z.object({
  orderId: z.string(),
  remindersSent: z.number().int().nonnegative(),
  reminderDeliveryId: z.string().uuid().optional(),
  reminderAttempt: z
    .object({ sequence: z.number().int().positive(), startedAt: z.string().datetime() })
    .optional(),
});
export type RecurringOrderPeriod = z.infer<typeof recurringOrderPeriodSchema>;

export const recurringOrderOriginSchema = z.object({
  scheduleId: z.string().uuid(),
  date: z.string(),
  version: z.number().int().positive(),
  dueDate: z.string(),
});
export type RecurringOrderOrigin = z.infer<typeof recurringOrderOriginSchema>;

export abstract class RecurringPurchaseOrderStore {
  abstract getOrigin(
    scope: PurchaseScheduleScope,
    orderId: string,
    tx: TransactionContext
  ): Promise<RecurringOrderOrigin | null>;
  abstract setOrigin(
    scope: PurchaseScheduleScope,
    orderId: string,
    origin: RecurringOrderOrigin,
    tx: TransactionContext
  ): Promise<void>;
  abstract lock(scope: PurchaseScheduleScope, id: string, tx: TransactionContext): Promise<void>;
  abstract list(scope: PurchaseScheduleScope): Promise<RecurringOrderRecord[]>;
  abstract get(
    scope: PurchaseScheduleScope,
    id: string,
    tx: TransactionContext
  ): Promise<RecurringOrderRecord | null>;
  abstract save(
    scope: PurchaseScheduleScope,
    record: RecurringOrderRecord,
    tx: TransactionContext
  ): Promise<void>;
  abstract getPeriod(
    scope: PurchaseScheduleScope,
    id: string,
    date: string,
    tx: TransactionContext
  ): Promise<RecurringOrderPeriod | null>;
  abstract savePeriod(
    scope: PurchaseScheduleScope,
    id: string,
    date: string,
    period: RecurringOrderPeriod,
    tx: TransactionContext
  ): Promise<void>;
}

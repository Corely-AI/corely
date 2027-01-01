import {
  FinanceFollowUpHistorySchema,
  FinanceFollowUpReferenceSchema,
  FinanceFollowUpStateSchema,
  localDateSchema,
  utcInstantSchema,
  type FinanceFollowUpSettings,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";

export type FinanceFollowUpScope = { tenantId: string; workspaceId: string };

export const StoredFinanceFollowUpSchema = z.object({
  reference: FinanceFollowUpReferenceSchema,
  sourceRevision: z.string(),
  version: z.number().int().positive(),
  settingsVersion: z.number().int().nonnegative(),
  recipientUserId: z.string(),
  state: FinanceFollowUpStateSchema,
  tracked: z.boolean(),
  dueOn: localDateSchema,
  attempts: z.number().int().nonnegative(),
  nextReminderAt: utcInstantSchema.nullable(),
  snoozedUntil: localDateSchema.nullable(),
  history: z.array(FinanceFollowUpHistorySchema),
});
export type StoredFinanceFollowUp = z.infer<typeof StoredFinanceFollowUpSchema>;

export abstract class FinanceFollowUpStore {
  abstract lock(scope: FinanceFollowUpScope, tx: TransactionContext): Promise<void>;
  abstract settings(
    scope: FinanceFollowUpScope,
    tx?: TransactionContext
  ): Promise<FinanceFollowUpSettings | null>;
  abstract saveSettings(
    scope: FinanceFollowUpScope,
    settings: FinanceFollowUpSettings,
    tx: TransactionContext
  ): Promise<void>;
  abstract get(
    scope: FinanceFollowUpScope,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredFinanceFollowUp | null>;
  abstract save(
    scope: FinanceFollowUpScope,
    id: string,
    value: StoredFinanceFollowUp,
    tx: TransactionContext
  ): Promise<void>;
}

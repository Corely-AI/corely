import type { TransactionContext } from "@corely/kernel";
import { SupportEmailCcSchema } from "@corely/contracts";
import { z } from "zod";

export type SupportEmailScope = { tenantId: string; workspaceId: string };

export const supportEmailSettingsRecordSchema = z.object({
  enabled: z.boolean(),
  routeId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .nullable(),
  revision: z.number().int().nonnegative(),
  lastSuccessfulTestAt: z.string().datetime().nullable(),
  pendingTest: z.object({ subject: z.string(), expiresAt: z.string().datetime() }).nullable(),
  defaultCc: SupportEmailCcSchema.optional(),
});

export type SupportEmailSettingsRecord = z.infer<typeof supportEmailSettingsRecordSchema>;

export const SUPPORT_EMAIL_STORE = Symbol("SUPPORT_EMAIL_STORE");

export interface SupportEmailStore {
  lock(scope: SupportEmailScope, tx: TransactionContext): Promise<void>;
  get(
    scope: SupportEmailScope,
    tx?: TransactionContext
  ): Promise<SupportEmailSettingsRecord | null>;
  save(
    scope: SupportEmailScope,
    settings: SupportEmailSettingsRecord,
    tx: TransactionContext
  ): Promise<void>;
  register(scope: SupportEmailScope, routeId: string, tx: TransactionContext): Promise<void>;
  locate(routeId: string, tx?: TransactionContext): Promise<SupportEmailScope | null>;
}

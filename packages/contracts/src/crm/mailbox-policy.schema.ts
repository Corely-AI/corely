import { z } from "zod";
const userIds = z
  .array(z.string().min(1).max(200))
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, "Use distinct users");
const mailboxPolicyFields = {
  enabled: z.boolean(),
  readerUserIds: userIds,
  senderUserIds: userIds,
  blockedRecipients: z
    .array(
      z
        .string()
        .trim()
        .email()
        .transform((value) => value.toLowerCase())
    )
    .max(200),
  allowRecordSharing: z.boolean(),
  syncSince: z.string().datetime().nullable(),
};
export const CrmMailboxPolicySchema = z
  .object({
    mailboxId: z.string().min(1).max(200),
    version: z.number().int().nonnegative(),
    ownerUserId: z.string().nullable(),
    consentedAt: z.string().datetime().nullable(),
    ...mailboxPolicyFields,
  })
  .strict();
export type CrmMailboxPolicy = z.infer<typeof CrmMailboxPolicySchema>;
export const CrmMailboxPolicyViewSchema = CrmMailboxPolicySchema.extend({
  connectionUpdatedAt: z.string().datetime(),
  connectionVersion: z.string().regex(/^[a-f0-9]{64}$/),
  connectionStatus: z.enum(["active", "invalid", "disabled"]),
  requiresReapproval: z.boolean(),
});
export type CrmMailboxPolicyView = z.infer<typeof CrmMailboxPolicyViewSchema>;
export const SetCrmMailboxPolicySchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    connectionVersion: z.string().regex(/^[a-f0-9]{64}$/),
    confirmed: z.literal(true),
    idempotencyKey: z.string().min(1).max(200),
    ...mailboxPolicyFields,
  })
  .strict();
export type SetCrmMailboxPolicy = z.infer<typeof SetCrmMailboxPolicySchema>;
export const CrmMailboxPolicyFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    mailboxId: z.string().min(1),
    version: z.number().int().positive(),
    actorUserId: z.string().min(1),
    enabled: z.boolean(),
  })
  .strict();

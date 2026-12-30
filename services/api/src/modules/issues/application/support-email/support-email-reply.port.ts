import { SupportEmailReplySchema } from "@corely/contracts";
import type { EmailSenderPort, TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type { SupportEmailScope } from "./support-email-store.port";

export const supportEmailReplyRecordSchema = SupportEmailReplySchema.omit({
  canRecover: true,
  canReplace: true,
  canAcknowledgeUncertainty: true,
}).extend({
  replyTo: z.string().email(),
  messageId: z.string(),
  references: z.array(z.string()),
  clockStartedAt: z.string().datetime().nullable(),
  firstAttemptAt: z.string().datetime().nullable(),
  activeLease: z.string().uuid().nullable(),
  leaseUntil: z.string().datetime().nullable(),
  providerId: z.string().nullable(),
  generation: z.number().int().nonnegative(),
  queuedAt: z.string().datetime().optional(),
});

export type SupportEmailReplyRecord = z.infer<typeof supportEmailReplyRecordSchema>;
export type ReplyScope = SupportEmailScope & { ticketId: string };

export const SUPPORT_EMAIL_REPLY_STORE = Symbol("SUPPORT_EMAIL_REPLY_STORE");
export interface SupportEmailReplyStore {
  locate(id: string): Promise<ReplyScope | null>;
  list(scope: ReplyScope, tx?: TransactionContext): Promise<SupportEmailReplyRecord[]>;
  get(
    scope: ReplyScope,
    id: string,
    tx?: TransactionContext
  ): Promise<SupportEmailReplyRecord | null>;
  insert(scope: ReplyScope, reply: SupportEmailReplyRecord, tx: TransactionContext): Promise<void>;
  save(scope: ReplyScope, reply: SupportEmailReplyRecord, tx: TransactionContext): Promise<void>;
}

export const SUPPORT_EMAIL_REPLY_PROVIDER = Symbol("SUPPORT_EMAIL_REPLY_PROVIDER");
export type SupportEmailReplyIdentity = SupportEmailScope & { from: string; replyTo: string };
export type SupportEmailDeliveryEvent = {
  providerId: string;
  messageId?: string;
  occurredAt?: string;
  from: string;
  to: string[];
  status: "accepted" | "delivered" | "failed" | "bounced" | "complained" | "delayed";
};
export interface SupportEmailReplyProvider extends EmailSenderPort {
  identity: SupportEmailReplyIdentity | null;
  dispatchEnabled: boolean;
  lookupEnabled?: boolean;
  lookup(providerId: string): Promise<SupportEmailDeliveryEvent | null>;
}

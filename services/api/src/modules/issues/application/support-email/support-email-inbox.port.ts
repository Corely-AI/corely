import { z } from "zod";
import {
  SupportEmailIntakeReasonSchema,
  type SupportEmailIntakeReason,
  type SupportEmailReceiptStatusSchema,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { SupportEmailScope } from "./support-email-store.port";

export const supportEmailPayloadSchema = z.object({
  from: z.object({ email: z.string().email(), name: z.string().optional() }).nullable(),
  sentAt: z.string().datetime(),
  subject: z.string(),
  body: z.string(),
  locale: z.string().optional(),
  senderVerified: z.boolean(),
  messageId: z.string().nullable(),
  references: z.array(z.string()),
  referenced: z.boolean(),
  quarantineReason: SupportEmailIntakeReasonSchema.nullable(),
  attachmentsOverflow: z.boolean().optional(),
  skipUnavailableAttachments: z.boolean().optional(),
  attachments: z.array(
    z.object({
      id: z.string(),
      filename: z.string(),
      contentType: z.string(),
      size: z.number().int().nonnegative(),
      inline: z.boolean(),
    })
  ),
});
export type SupportEmailPayload = z.infer<typeof supportEmailPayloadSchema>;
export type SupportEmailImage = {
  filename: string;
  contentType: "image/png" | "image/jpeg";
  bytes: Buffer;
};

export interface SupportEmailProvider {
  retrieve(emailId: string): Promise<SupportEmailPayload>;
  download(emailId: string, attachmentId: string): Promise<Buffer | null>;
}
export const SUPPORT_EMAIL_PROVIDER = Symbol("SUPPORT_EMAIL_PROVIDER");

export type SupportEmailReceipt = {
  id: string;
  status: z.infer<typeof SupportEmailReceiptStatusSchema>;
  reason: SupportEmailIntakeReason | null;
  revision: number;
  released: boolean;
  providerEmailId: string;
  payload: SupportEmailPayload | null;
  ticketId: string | null;
  originalMessage: boolean;
  receivedAt: Date;
  updatedAt: Date;
};
export type SupportEmailReceiptPatch = Partial<
  Pick<
    SupportEmailReceipt,
    "status" | "reason" | "released" | "payload" | "ticketId" | "originalMessage"
  >
>;

export interface SupportEmailInboxStore {
  admit(scope: SupportEmailScope, emailId: string, tx: TransactionContext): Promise<string | null>;
  get(
    scope: SupportEmailScope,
    id: string,
    tx?: TransactionContext
  ): Promise<SupportEmailReceipt | null>;
  change(
    scope: SupportEmailScope,
    id: string,
    revision: number,
    patch: SupportEmailReceiptPatch,
    tx: TransactionContext
  ): Promise<boolean>;
  review(scope: SupportEmailScope, offset: number, limit: number): Promise<SupportEmailReceipt[]>;
  appliedMessageCount(
    scope: SupportEmailScope,
    ticketId: string,
    tx?: TransactionContext
  ): Promise<number>;
  conversation(
    scope: SupportEmailScope,
    ticketId: string,
    tx?: TransactionContext
  ): Promise<SupportEmailReceipt[]>;
  latestApplied(
    scope: SupportEmailScope,
    ticketId: string,
    take: number,
    tx?: TransactionContext
  ): Promise<SupportEmailReceipt[]>;
  references(
    scope: SupportEmailScope,
    messageIds: readonly string[],
    tx?: TransactionContext
  ): Promise<Array<{ messageId: string; ticketId: string }>>;
  registerReference(
    scope: SupportEmailScope,
    ticketId: string,
    messageId: string,
    tx: TransactionContext
  ): Promise<boolean>;
}
export const SUPPORT_EMAIL_INBOX_STORE = Symbol("SUPPORT_EMAIL_INBOX_STORE");

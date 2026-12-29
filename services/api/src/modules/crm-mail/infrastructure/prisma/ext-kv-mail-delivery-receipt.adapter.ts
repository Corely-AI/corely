import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CrmMailDeliveryReceiptSchema } from "@corely/contracts";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import type {
  MailDeliveryOwner,
  MailDeliveryReceiptPort,
  StoredMailDeliveryReceipt,
} from "../../application/ports/mail-delivery-receipt.port";
const schema = CrmMailDeliveryReceiptSchema.omit({ canRetry: true })
  .extend({
    outreach: z
      .object({
        leadId: z.string().optional(),
        dealId: z.string().optional(),
        partyId: z.string().optional(),
        contactLead: z.boolean().optional(),
      })
      .strict()
      .optional(),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    policyVersion: z.number().int().positive(),
    leaseId: z.string().uuid().nullable(),
    leaseUntil: z.string().datetime().nullable(),
    providerThreadId: z.string().min(1).max(1000).optional(),
    providerMessageId: z.string().min(1).max(1000).nullable(),
  })
  .strict();
const unsubscribeHeadersSchema = z.record(
  z.enum(["List-Unsubscribe", "List-Unsubscribe-Post"]),
  z.string()
);
const key = (owner: MailDeliveryOwner, id: string) => ({
  tenantId: owner.tenantId,
  moduleId: "crm-mail",
  scope: JSON.stringify(["delivery:v1", owner.workspaceId, owner.mailboxId, owner.userId]),
  key: id,
});
const unsubscribeKey = (owner: MailDeliveryOwner, id: string) => key(owner, `${id}:unsubscribe`);
@Injectable()
export class ExtKvMailDeliveryReceiptAdapter implements MailDeliveryReceiptPort {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(owner: MailDeliveryOwner, id: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.mail.delivery", key(owner, id)])},0))::text`;
  }
  async get(
    owner: MailDeliveryOwner,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredMailDeliveryReceipt | null> {
    const row = await this.kv.get(key(owner, id), tx);
    if (!row) {
      return null;
    }
    const value = schema.parse(row.value);
    if (value.id !== id) {
      throw new ValidationError("Invalid delivery receipt scope");
    }
    return {
      id: value.id,
      state: value.state,
      version: value.version,
      providerKind: value.providerKind,
      createdAt: value.createdAt,
      expiresAt: value.expiresAt,
      firstAttemptAt: value.firstAttemptAt,
      acceptedAt: value.acceptedAt,
      attempts: value.attempts,
      messageId: value.messageId,
      fingerprint: value.fingerprint,
      policyVersion: value.policyVersion,
      leaseId: value.leaseId,
      leaseUntil: value.leaseUntil,
      providerThreadId: value.providerThreadId,
      providerMessageId: value.providerMessageId,
      outreach: value.outreach,
    };
  }
  async save(owner: MailDeliveryOwner, receipt: StoredMailDeliveryReceipt, tx: TransactionContext) {
    await this.kv.set({ ...key(owner, receipt.id), value: schema.parse(receipt) }, tx);
    if (receipt.state === "ACCEPTED" && receipt.providerKind === "resend") {
      await getPrismaClient(this.prisma, tx).extKv.deleteMany({
        where: unsubscribeKey(owner, receipt.id),
      });
    }
  }

  async getResendUnsubscribeHeaders(owner: MailDeliveryOwner, id: string, tx: TransactionContext) {
    const row = await this.kv.get(unsubscribeKey(owner, id), tx);
    return row ? unsubscribeHeadersSchema.parse(row.value) : null;
  }

  async saveResendUnsubscribeHeaders(
    owner: MailDeliveryOwner,
    id: string,
    headers: Record<string, string>,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        ...unsubscribeKey(owner, id),
        value: unsubscribeHeadersSchema.parse(headers),
      },
      tx
    );
  }
}

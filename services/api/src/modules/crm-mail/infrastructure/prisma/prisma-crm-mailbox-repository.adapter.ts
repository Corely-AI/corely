import { Inject, Injectable } from "@nestjs/common";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type TransactionContext,
} from "@corely/kernel";
import { getPrismaClient, PrismaService, EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  IntegrationKindSchema,
  type CrmMailboxDto,
  type CrmMailMessageDto,
  type CrmMailThreadDto,
} from "@corely/contracts";
import type { NormalizedEmailAddress, NormalizedEmailMessage } from "@corely/integrations-core";
import type {
  CrmMailboxRecord,
  CrmMailboxRepositoryPort,
  MailboxOutreachCallbacks,
} from "../../application/ports/crm-mailbox-repository.port";

const syncedOutcomeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reply"), originalExternalId: z.string().min(1) }),
  z.object({
    type: z.literal("bounce"),
    originalExternalId: z.string().min(1),
    recipientKeys: z.array(z.string()),
  }),
]);
type SyncedOutcome = z.infer<typeof syncedOutcomeSchema>;

@Injectable()
export class PrismaCrmMailboxRepositoryAdapter implements CrmMailboxRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort
  ) {}

  async findOutboundMailboxId(tenantId: string, workspaceId: string, messageId: string) {
    const row = await this.prisma.crmMailMessage.findFirst({
      where: { id: messageId, tenantId, workspaceId, direction: "OUTBOUND" },
      select: { mailboxId: true },
    });
    return row?.mailboxId ?? null;
  }

  private checkpoint(tenantId: string, workspaceId: string, mailboxId: string) {
    return {
      tenantId,
      moduleId: "crm-mail",
      scope: JSON.stringify(["sync:v1", workspaceId, mailboxId]),
      key: "version",
    };
  }
  private async revision(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    tx?: TransactionContext
  ) {
    const stored = await this.kv.get(this.checkpoint(tenantId, workspaceId, mailboxId), tx);
    if (!stored) {
      return 0;
    }
    if (
      typeof stored.value !== "number" ||
      !Number.isSafeInteger(stored.value) ||
      stored.value < 0 ||
      stored.value >= Number.MAX_SAFE_INTEGER
    ) {
      throw new ValidationError("Invalid mailbox checkpoint");
    }
    return stored.value;
  }

  async createMailbox(input: {
    tenantId: string;
    workspaceId: string;
    integrationConnectionId: string;
    providerKind: string;
    address: string;
    displayName?: string | null;
  }): Promise<CrmMailboxDto> {
    const row = await this.prisma.crmMailbox.create({
      data: {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        integrationConnectionId: input.integrationConnectionId,
        providerKind: input.providerKind,
        address: input.address,
        displayName: input.displayName ?? null,
      },
    });

    return this.toMailboxDto(row);
  }

  async listMailboxes(tenantId: string, workspaceId: string) {
    const rows = await this.prisma.crmMailbox.findMany({
      where: { tenantId, workspaceId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 101,
    });
    return rows.map((row) => this.toMailboxDto(row));
  }
  async listMessages(tenantId: string, workspaceId: string, mailboxId: string) {
    const rows = await this.prisma.crmMailMessage.findMany({
      where: { tenantId, workspaceId, mailboxId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 51,
    });
    return rows.map((row) => this.toMessageDto(row));
  }
  findResendRecipients(tenantId: string, address: string) {
    return this.prisma.crmMailbox.findMany({
      where: {
        tenantId,
        providerKind: "resend",
        address: { equals: address, mode: "insensitive" },
      },
      take: 2,
    });
  }

  async replyContext(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    messageId: string,
    tx?: TransactionContext
  ) {
    const row = await getPrismaClient(this.prisma, tx).crmMailMessage.findFirst({
      where: { tenantId, workspaceId, mailboxId, id: messageId, direction: "INBOUND" },
      include: { thread: { select: { externalThreadId: true } } },
    });
    if (!row) {
      return null;
    }
    const metadata = row.rawJson;
    const value =
      typeof metadata === "object" && metadata && "internetMessageId" in metadata
        ? metadata.internetMessageId
        : undefined;
    const addresses =
      typeof metadata === "object" && metadata && "replyAddresses" in metadata
        ? metadata.replyAddresses
        : undefined;
    const sender = this.toMessageDto(row).from?.email.toLowerCase();
    return {
      graphReplySafe:
        Array.isArray(addresses) &&
        addresses.every(
          (address) => typeof address === "string" && address.toLowerCase() === sender
        ),
      externalMessageId: row.externalMessageId,
      externalThreadId: row.thread.externalThreadId,
      internetMessageId:
        typeof value === "string" && value.trim() === value && /^<[^<>\s]{1,998}>$/.test(value)
          ? value
          : undefined,
    };
  }

  async findSentMessage(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    externalId: string
  ) {
    const row = await this.prisma.crmMailMessage.findFirst({
      where: {
        tenantId,
        workspaceId,
        mailboxId,
        direction: "OUTBOUND",
        externalMessageId: externalId,
      },
    });
    return row ? this.toMessageDto(row) : null;
  }

  async findMailboxById(tenantId: string, mailboxId: string): Promise<CrmMailboxRecord | null> {
    const row = await this.prisma.crmMailbox.findFirst({
      where: {
        tenantId,
        id: mailboxId,
      },
    });

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      integrationConnectionId: row.integrationConnectionId,
      providerKind: row.providerKind,
      address: row.address,
      displayName: row.displayName,
      syncCursor: row.syncCursor,
      syncVersion: await this.revision(tenantId, row.workspaceId, row.id),
    };
  }

  async findMessageById(
    tenantId: string,
    workspaceId: string,
    mailboxId: string,
    messageId: string,
    tx?: TransactionContext
  ): Promise<CrmMailMessageDto | null> {
    const row = await getPrismaClient(this.prisma, tx).crmMailMessage.findFirst({
      where: { id: messageId, tenantId, workspaceId, mailboxId },
    });
    return row ? this.toMessageDto(row) : null;
  }

  async lockDeliveryEvent(
    tenantId: string,
    workspaceId: string,
    providerMessageId: string,
    tx: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.mail.delivery.event", tenantId, workspaceId, providerMessageId])}, 0))::text`;
  }

  async createOutgoingMessage(
    input: Parameters<CrmMailboxRepositoryPort["createOutgoingMessage"]>[0],
    transaction?: TransactionContext
  ): Promise<CrmMailMessageDto> {
    const write = async (client: Prisma.TransactionClient): Promise<CrmMailMessageDto> => {
      const thread = await client.crmMailThread.upsert({
        where: {
          mailboxId_externalThreadId: {
            mailboxId: input.mailboxId,
            externalThreadId: input.externalThreadId ?? input.externalMessageId,
          },
        },
        create: {
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          mailboxId: input.mailboxId,
          externalThreadId: input.externalThreadId ?? input.externalMessageId,
          subject: input.subject,
          snippet: null,
          lastMessageAt: new Date(input.acceptedAt ?? Date.now()),
        },
        update: {
          subject: input.subject,
          lastMessageAt: new Date(input.acceptedAt ?? Date.now()),
        },
      });

      const row = await client.crmMailMessage.upsert({
        where: {
          mailboxId_externalMessageId: {
            mailboxId: input.mailboxId,
            externalMessageId: input.externalMessageId,
          },
        },
        create: {
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          mailboxId: input.mailboxId,
          threadId: thread.id,
          externalMessageId: input.externalMessageId,
          direction: "OUTBOUND",
          subject: input.subject,
          fromJson: this.toNullableJsonInput(input.from ? { email: input.from } : null),
          toJson: this.toNullableJsonInput(input.to),
          ccJson: this.toNullableJsonInput(input.cc),
          bccJson: this.toNullableJsonInput(input.bcc),
          snippet: null,
          bodyPreview: input.bodyPreview ?? null,
          sentAt: this.asDate(input.acceptedAt),
        },
        update: {
          threadId: thread.id,
          direction: "OUTBOUND",
          subject: input.subject,
          fromJson: this.toNullableJsonInput(input.from ? { email: input.from } : null),
          sentAt: this.asDate(input.acceptedAt),
          receivedAt: null,
          bodyPreview: input.bodyPreview ?? null,
          toJson: this.toNullableJsonInput(input.to),
          ccJson: this.toNullableJsonInput(input.cc),
          bccJson: this.toNullableJsonInput(input.bcc),
        },
      });

      return this.toMessageDto(row);
    };
    return transaction
      ? write(getPrismaClient(this.prisma, transaction))
      : this.prisma.$transaction(write);
  }

  async lockSync(tenantId: string, workspaceId: string, mailboxId: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.mailbox.sync", tenantId, workspaceId, mailboxId])},0))::text`;
  }

  async reconcileSyncedOutcomes(
    tenantId: string,
    workspaceId: string,
    original: CrmMailMessageDto,
    callbacks: MailboxOutreachCallbacks,
    transaction: TransactionContext
  ) {
    const tx = getPrismaClient(this.prisma, transaction);
    const inbound = await tx.crmMailMessage.findMany({
      where: {
        tenantId,
        workspaceId,
        mailboxId: original.mailboxId,
        direction: "INBOUND",
        rawJson: {
          path: ["outreachOutcome", "originalExternalId"],
          equals: original.externalMessageId,
        },
      },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    });
    for (const row of inbound) {
      const metadata = row.rawJson;
      if (metadata && typeof metadata === "object" && "outreachOutcome" in metadata) {
        const outcome = syncedOutcomeSchema.safeParse(metadata.outreachOutcome);
        if (outcome.success) {
          await this.applySyncedOutcome(
            original,
            this.toMessageDto(row),
            outcome.data,
            callbacks,
            transaction
          );
        }
      }
    }
  }

  private async applySyncedOutcome(
    original: CrmMailMessageDto,
    inbound: CrmMailMessageDto,
    outcome: SyncedOutcome,
    callbacks: MailboxOutreachCallbacks,
    tx: TransactionContext
  ) {
    if (!inbound.receivedAt) {
      return;
    }
    if (outcome.type === "bounce") {
      if (
        [...original.to, ...original.cc, ...original.bcc].some(({ email }) =>
          outcome.recipientKeys.includes(stableDigest(email.toLowerCase()))
        )
      ) {
        await callbacks.onBounce?.(original.id, new Date(inbound.receivedAt), tx);
      }
    } else if (
      original.sentAt &&
      Date.parse(original.sentAt) < Date.parse(inbound.receivedAt) &&
      original.to.some(({ email }) => email.toLowerCase() === inbound.from?.email.toLowerCase())
    ) {
      await callbacks.onReply?.(
        original.id,
        { id: inbound.id, mailboxId: inbound.mailboxId, receivedAt: inbound.receivedAt },
        tx
      );
    }
  }

  async upsertSyncedMessages(
    input: MailboxOutreachCallbacks & {
      tenantId: string;
      workspaceId: string;
      mailboxId: string;
      messages: NormalizedEmailMessage[];
      expectedCursor?: string | null;
      expectedSyncVersion?: number;
      cursor?: string | null;
      preserveCheckpoint?: boolean;
    }
  ): Promise<{
    mailbox: CrmMailboxDto;
    threads: CrmMailThreadDto[];
    messages: CrmMailMessageDto[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      const transaction = tx as unknown as TransactionContext;
      await this.lockSync(input.tenantId, input.workspaceId, input.mailboxId, transaction);
      const current = await tx.crmMailbox.findFirst({
        where: { id: input.mailboxId, tenantId: input.tenantId, workspaceId: input.workspaceId },
      });
      if (!current) {
        throw new NotFoundError("Mailbox not found");
      }
      if (input.expectedCursor !== undefined && current.syncCursor !== input.expectedCursor) {
        throw new ConflictError("Mailbox checkpoint changed; reload before syncing again");
      }
      const version = await this.revision(
        input.tenantId,
        input.workspaceId,
        input.mailboxId,
        transaction
      );
      if (input.expectedSyncVersion !== undefined && version !== input.expectedSyncVersion) {
        throw new ConflictError("Mailbox checkpoint changed; reload before syncing again");
      }
      const threadDtos: CrmMailThreadDto[] = [];
      const messageDtos: CrmMailMessageDto[] = [];

      for (const message of input.messages) {
        const existing = await tx.crmMailMessage.findFirst({
          where: {
            tenantId: input.tenantId,
            workspaceId: input.workspaceId,
            mailboxId: input.mailboxId,
            externalMessageId: message.externalId,
          },
          select: { direction: true, rawJson: true },
        });
        if (existing?.direction === "OUTBOUND") {
          continue;
        }
        let outreachOutcome: SyncedOutcome | undefined;
        if (input.onBounce && message.deliveryFailure) {
          outreachOutcome = {
            type: "bounce",
            originalExternalId: message.deliveryFailure.originalExternalId,
            recipientKeys: message.deliveryFailure.recipients.map((email) =>
              stableDigest(email.toLowerCase())
            ),
          };
        } else if (
          input.onReply &&
          message.replyKind === "human" &&
          message.replyToExternalId &&
          message.from &&
          message.from.email.toLowerCase() !== current.address.toLowerCase()
        ) {
          outreachOutcome = { type: "reply", originalExternalId: message.replyToExternalId };
        }
        const previous = existing?.rawJson;
        const priorOutcome =
          previous && typeof previous === "object" && "outreachOutcome" in previous
            ? syncedOutcomeSchema.safeParse(previous.outreachOutcome).data
            : undefined;
        outreachOutcome ??= priorOutcome;
        const replyMetadata =
          message.internetMessageId || message.replyAddresses || outreachOutcome
            ? {
                internetMessageId: message.internetMessageId,
                replyAddresses: message.replyAddresses,
                outreachOutcome,
              }
            : null;
        const externalThreadId = message.threadId ?? message.externalId;
        const thread = await tx.crmMailThread.upsert({
          where: {
            mailboxId_externalThreadId: {
              mailboxId: input.mailboxId,
              externalThreadId,
            },
          },
          create: {
            tenantId: input.tenantId,
            workspaceId: input.workspaceId,
            mailboxId: input.mailboxId,
            externalThreadId,
            subject: message.subject,
            snippet: message.snippet ?? null,
            lastMessageAt: this.asDate(message.receivedAt ?? message.sentAt),
          },
          update: {
            subject: message.subject,
            snippet: message.snippet ?? null,
            lastMessageAt: this.asDate(message.receivedAt ?? message.sentAt),
          },
        });

        const row = await tx.crmMailMessage.upsert({
          where: {
            mailboxId_externalMessageId: {
              mailboxId: input.mailboxId,
              externalMessageId: message.externalId,
            },
          },
          create: {
            tenantId: input.tenantId,
            workspaceId: input.workspaceId,
            mailboxId: input.mailboxId,
            threadId: thread.id,
            externalMessageId: message.externalId,
            direction: "INBOUND",
            subject: message.subject,
            fromJson: this.toNullableJsonInput(message.from ?? null),
            toJson: this.toNullableJsonInput(message.to),
            ccJson: this.toNullableJsonInput(message.cc),
            bccJson: this.toNullableJsonInput(message.bcc),
            snippet: message.snippet ?? null,
            bodyPreview: message.bodyPreview ?? null,
            sentAt: this.asDate(message.sentAt),
            receivedAt: this.asDate(message.receivedAt),
            rawJson: this.toNullableJsonInput(replyMetadata),
          },
          update: {
            threadId: thread.id,
            subject: message.subject,
            fromJson: this.toNullableJsonInput(message.from ?? null),
            toJson: this.toNullableJsonInput(message.to),
            ccJson: this.toNullableJsonInput(message.cc),
            bccJson: this.toNullableJsonInput(message.bcc),
            snippet: message.snippet ?? null,
            bodyPreview: message.bodyPreview ?? null,
            sentAt: this.asDate(message.sentAt),
            receivedAt: this.asDate(message.receivedAt),
            ...(replyMetadata ? { rawJson: this.toNullableJsonInput(replyMetadata) } : {}),
          },
        });

        const inbound = this.toMessageDto(row);
        if (outreachOutcome) {
          const original = await tx.crmMailMessage.findFirst({
            where: {
              tenantId: input.tenantId,
              workspaceId: input.workspaceId,
              mailboxId: input.mailboxId,
              externalMessageId: outreachOutcome.originalExternalId,
              direction: "OUTBOUND",
            },
          });
          if (original) {
            await this.applySyncedOutcome(
              this.toMessageDto(original),
              inbound,
              outreachOutcome,
              input,
              transaction
            );
          }
        } else if (
          input.onReply &&
          message.replyKind === "human" &&
          row.direction === "INBOUND" &&
          message.from &&
          (message.threadId || message.replyToExternalId) &&
          message.receivedAt
        ) {
          const candidates = await tx.crmMailMessage.findMany({
            where: {
              tenantId: input.tenantId,
              workspaceId: input.workspaceId,
              mailboxId: input.mailboxId,
              ...(message.replyToExternalId
                ? { externalMessageId: message.replyToExternalId }
                : { threadId: thread.id }),
              direction: "OUTBOUND",
              sentAt: { lt: row.receivedAt ?? undefined },
            },
            take: 2,
          });
          const original = candidates.length === 1 ? this.toMessageDto(candidates[0]) : null;
          if (
            original?.to.some(
              (address) => address.email.toLowerCase() === message.from?.email.toLowerCase()
            ) &&
            message.from.email.toLowerCase() !== current.address.toLowerCase()
          ) {
            await input.onReply(
              original.id,
              { id: row.id, mailboxId: row.mailboxId, receivedAt: message.receivedAt },
              transaction
            );
          }
        }
        threadDtos.push(this.toThreadDto(thread));
        messageDtos.push(inbound);
      }

      if (input.preserveCheckpoint) {
        return {
          mailbox: { ...this.toMailboxDto(current), syncVersion: version },
          messages: messageDtos,
          threads: threadDtos,
        };
      }
      const mailbox = await tx.crmMailbox.update({
        where: {
          id: input.mailboxId,
        },
        data: {
          syncCursor: input.cursor ?? null,
        },
      });

      await this.kv.set(
        {
          ...this.checkpoint(input.tenantId, input.workspaceId, input.mailboxId),
          value: version + 1,
        },
        transaction
      );
      return {
        mailbox: { ...this.toMailboxDto(mailbox), syncVersion: version + 1 },
        threads: threadDtos,
        messages: messageDtos,
      };
    });
  }

  private asDate(value?: string | null): Date | null {
    if (!value) {
      return null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private toNullableJsonInput(value: unknown): Prisma.JsonNullValueInput | Prisma.InputJsonValue {
    if (value === null || value === undefined) {
      return Prisma.JsonNull;
    }

    return value as Prisma.InputJsonValue;
  }

  private toMailboxDto(row: {
    id: string;
    tenantId: string;
    workspaceId: string;
    integrationConnectionId: string;
    providerKind: string;
    address: string;
    displayName: string | null;
    syncCursor: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): CrmMailboxDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      integrationConnectionId: row.integrationConnectionId,
      providerKind: IntegrationKindSchema.parse(row.providerKind),
      address: row.address,
      displayName: row.displayName ?? null,
      syncCursor: row.syncCursor ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toThreadDto(row: {
    id: string;
    mailboxId: string;
    externalThreadId: string;
    subject: string | null;
    snippet: string | null;
    lastMessageAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): CrmMailThreadDto {
    return {
      id: row.id,
      mailboxId: row.mailboxId,
      externalThreadId: row.externalThreadId,
      subject: row.subject ?? null,
      snippet: row.snippet ?? null,
      lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toMessageDto(row: {
    id: string;
    mailboxId: string;
    threadId: string;
    externalMessageId: string;
    direction: "INBOUND" | "OUTBOUND";
    subject: string | null;
    fromJson: unknown;
    toJson: unknown;
    ccJson: unknown;
    bccJson: unknown;
    snippet: string | null;
    bodyPreview: string | null;
    sentAt: Date | null;
    receivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): CrmMailMessageDto {
    return {
      id: row.id,
      mailboxId: row.mailboxId,
      threadId: row.threadId,
      externalMessageId: row.externalMessageId,
      direction: row.direction,
      subject: row.subject ?? null,
      from: this.toAddress(row.fromJson),
      to: this.toAddressList(row.toJson),
      cc: this.toAddressList(row.ccJson),
      bcc: this.toAddressList(row.bccJson),
      snippet: row.snippet ?? null,
      bodyPreview: row.bodyPreview ?? null,
      sentAt: row.sentAt?.toISOString() ?? null,
      receivedAt: row.receivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toAddress(value: unknown): { name?: string | null; email: string } | null {
    if (!value || typeof value !== "object") {
      return null;
    }
    const candidate = value as { name?: unknown; email?: unknown };
    if (typeof candidate.email !== "string" || candidate.email.length === 0) {
      return null;
    }

    return {
      name: typeof candidate.name === "string" ? candidate.name : null,
      email: candidate.email,
    };
  }

  private toAddressList(value: unknown): Array<{ name?: string | null; email: string }> {
    if (!Array.isArray(value)) {
      return [];
    }

    return value
      .map((item) => this.toAddress(item))
      .filter((item): item is { name?: string | null; email: string } => Boolean(item));
  }
}

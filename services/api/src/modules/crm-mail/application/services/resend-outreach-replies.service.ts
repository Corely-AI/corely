import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { ConflictError, ForbiddenError } from "@corely/kernel";
import { CrmMailboxOutreachService } from "../../../crm";
import {
  IntegrationConnectionResolverService,
  IntegrationsEmailProviderService,
} from "../../../integrations";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MAILBOX_POLICY_PORT, type MailboxPolicyPort } from "../ports/mailbox-policy.port";
import { MailboxPolicyService } from "./mailbox-policy.service";
import { OutreachDeliveryEventsService } from "./outreach-delivery-events.service";

const emailAddress = z.string().email();
const email = (value: string) =>
  emailAddress.safeParse((value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim().toLowerCase()).data;

@Injectable()
export class ResendOutreachRepliesService {
  constructor(
    private readonly connections: IntegrationConnectionResolverService,
    private readonly provider: IntegrationsEmailProviderService,
    private readonly delivery: OutreachDeliveryEventsService,
    private readonly outreach: CrmMailboxOutreachService,
    private readonly policy: MailboxPolicyService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(MAILBOX_POLICY_PORT) private readonly policies: MailboxPolicyPort
  ) {}

  async replay(
    scope: { tenantId: string; workspaceId: string },
    pending: { mailboxId: string; inboundId: string }[]
  ) {
    for (const { mailboxId, inboundId } of pending) {
      const mailbox = await this.mailboxes.findMailboxById(scope.tenantId, mailboxId);
      if (mailbox?.workspaceId === scope.workspaceId && mailbox.providerKind === "resend") {
        await this.record(inboundId, [mailbox.address], mailboxId);
      }
      await this.delivery.forgetPendingReply(scope, inboundId);
    }
  }

  async record(
    id: string,
    recipients: string[],
    expectedMailboxId?: string
  ): Promise<"recorded" | "ignored"> {
    const addresses = [
      ...new Set(recipients.map(email).filter((value): value is string => !!value)),
    ];
    if (addresses.length !== 1) {
      return "ignored";
    }
    const tenantId = await this.connections.resolveResendWebhookTenant(addresses);
    if (!tenantId) {
      return "ignored";
    }
    const [mailbox, ambiguous] = await this.mailboxes.findResendRecipients(tenantId, addresses[0]);
    if (!mailbox || ambiguous || (expectedMailboxId && mailbox.id !== expectedMailboxId)) {
      return "ignored";
    }
    const scope = { tenantId, workspaceId: mailbox.workspaceId };
    const installedPolicy = await this.policies.get({ ...scope, mailboxId: mailbox.id });
    if (!installedPolicy?.ownerUserId) {
      return "ignored";
    }
    const actor = { ...scope, userId: installedPolicy.ownerUserId };
    try {
      const current = await this.policy.assert(actor, mailbox.id, "read");
      const reply = await this.provider.readResendReply({
        tenantId,
        connectionId: mailbox.integrationConnectionId,
        messageId: id,
        expectedConnectionFingerprint: current.connectionFingerprint,
      });
      const sender = email(reply.from);
      const receivedAt = new Date(reply.receivedAt);
      if (
        reply.id !== id ||
        !sender ||
        !reply.replyTo ||
        !reply.to.some((address) => email(address) === addresses[0]) ||
        !Number.isFinite(receivedAt.getTime()) ||
        sender === addresses[0] ||
        (current.syncSince && receivedAt < new Date(current.syncSince))
      ) {
        return "ignored";
      }
      const providerId = await this.delivery.resolveOrQueueReply(scope, reply.replyTo, {
        mailboxId: mailbox.id,
        inboundId: id,
      });
      if (!providerId) {
        return "ignored";
      }
      const original = await this.mailboxes.findSentMessage(
        tenantId,
        mailbox.workspaceId,
        mailbox.id,
        providerId
      );
      if (!original) {
        throw new ConflictError("The original outreach is still recording");
      }
      if (
        !original.sentAt ||
        receivedAt <= new Date(original.sentAt) ||
        !original.to.some((address) => address.email.toLowerCase() === sender)
      ) {
        return "ignored";
      }
      await this.mailboxes.upsertSyncedMessages({
        ...scope,
        mailboxId: mailbox.id,
        preserveCheckpoint: true,
        messages: [
          {
            externalId: id,
            threadId: providerId,
            replyKind: "human",
            replyToExternalId: providerId,
            internetMessageId: reply.internetMessageId,
            from: { email: sender },
            to: [{ email: addresses[0] }],
            cc: [],
            bcc: [],
            subject: reply.subject,
            bodyPreview: reply.preview,
            receivedAt: receivedAt.toISOString(),
          },
        ],
        onReply: async (originalId, message, tx) => {
          const fresh = await this.policy.assert(actor, mailbox.id, "read", tx);
          if (current.version !== fresh.version) {
            throw new ConflictError("Mailbox access changed");
          }
          await this.outreach.recordReply(scope, originalId, message, tx, providerId);
        },
      });
      return "recorded";
    } catch (error) {
      if (error instanceof ForbiddenError) {
        return "ignored";
      }
      throw error;
    }
  }
}

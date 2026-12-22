import { Inject, Injectable } from "@nestjs/common";
import { ShareCrmMailMessageSchema, type ShareCrmMailMessage } from "@corely/contracts";
import {
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CrmMailboxOutreachService, CrmSharedCommunicationService } from "../../../crm";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MailboxPolicyService } from "./mailbox-policy.service";
@Injectable()
export class MailboxSharingService {
  constructor(
    private readonly policies: MailboxPolicyService,
    private readonly records: CrmSharedCommunicationService,
    private readonly outreach: CrmMailboxOutreachService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort
  ) {}
  async share(ctx: UseCaseContext, mailboxId: string, messageId: string, raw: ShareCrmMailMessage) {
    const input = ShareCrmMailMessageSchema.parse(raw);
    const policy = await this.policies.assert(ctx, mailboxId, "share");
    const target = { type: input.target.type, id: input.target.id };
    await this.records.assertTarget(ctx, target);
    const result = await this.commands.runTransactional(
      JSON.stringify([
        "crm.mail.share",
        ctx.tenantId,
        ctx.workspaceId,
        mailboxId,
        messageId,
        target,
      ]),
      async (tx) => {
        const current = await this.policies.assert(ctx, mailboxId, "share", tx);
        if (current.version !== policy.version) {
          throw new ConflictError("Mailbox access changed; review sharing again");
        }
        const message = await this.mailboxes.findMessageById(
          ctx.tenantId,
          ctx.workspaceId,
          mailboxId,
          messageId,
          tx
        );
        if (!message) {
          throw new NotFoundError("Mailbox message not found");
        }
        const activityId = await this.outreach.existingLink(ctx, target, message, tx);
        const result = activityId
          ? { activityId }
          : await this.records.record(
              {
                target: { type: input.target.type, id: input.target.id },
                subject: message.subject || "Email",
                preview: message.bodyPreview || message.snippet,
                direction: message.direction,
                mailboxId,
                messageId,
                idempotencyKey: input.idempotencyKey,
              },
              { ...ctx, transaction: tx }
            );
        const fresh = await this.policies.assert(ctx, mailboxId, "share", tx);
        if (fresh.version !== current.version) {
          throw new ConflictError("Mailbox access changed");
        }
        return result;
      },
      stableDigest({ messageId, target: input.target })
    );
    await this.records.assertTarget(ctx, target);
    await this.policies.assert(ctx, mailboxId, "share");
    return result;
  }
}

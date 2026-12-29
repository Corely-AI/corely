import { Inject, Injectable } from "@nestjs/common";
import { NotFoundError, ForbiddenError, type UseCaseContext } from "@corely/kernel";
import { ListCrmMailboxesSchema, ListCrmMailboxMessagesSchema } from "@corely/contracts";
import { CrmJobAccessService, CrmMailboxOutreachService } from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { CrmMailboxReplyService } from "./crm-mailbox-reply.service";
import { MailboxPolicyService } from "./mailbox-policy.service";
import { OutreachEngagementService } from "./outreach-engagement.service";
@Injectable()
export class MailboxQueriesService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly outreach: CrmMailboxOutreachService,
    private readonly replies: CrmMailboxReplyService,
    private readonly policies: MailboxPolicyService,
    private readonly engagement: OutreachEngagementService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort
  ) {}
  async list(ctx: UseCaseContext, manage = false) {
    await this.access.assert(ctx, ["crm.deals.read"]);
    if (manage) {
      await this.policies.assertManager(ctx);
    }
    const rows = await this.mailboxes.listMailboxes(ctx.tenantId, ctx.workspaceId);
    const visible = [];
    for (const row of rows.slice(0, 100)) {
      let canRead = false,
        canSend = false;
      for (const capability of ["read", "send"] as const) {
        try {
          await this.policies.assert(ctx, row.id, capability);
          if (capability === "read") {
            canRead = true;
          } else {
            canSend = true;
          }
        } catch (error) {
          if (!(error instanceof ForbiddenError)) {
            throw error;
          }
        }
      }
      if (!manage && !canRead && !canSend) {
        continue;
      }
      visible.push({
        ...row,
        syncCursor: undefined,
        canRead,
        canSend,
        readsInbox: await this.policies.readsInbox(ctx.tenantId, row.integrationConnectionId),
      });
    }
    await this.access.assert(ctx, ["crm.deals.read"]);
    if (manage) {
      await this.policies.assertManager(ctx);
    }
    return ListCrmMailboxesSchema.parse({ items: visible, hasMore: manage && rows.length > 100 });
  }
  async outreachMessage(ctx: UseCaseContext, activityId: string) {
    const { mailboxId, messageId, resend } = await this.outreach.messageReference(ctx, activityId);
    const policy = await this.policies.assert(ctx, mailboxId, "read");
    const message = await this.mailboxes.findMessageById(
      ctx.tenantId,
      ctx.workspaceId,
      mailboxId,
      messageId
    );
    if (!message) {
      throw new NotFoundError("Outreach email not found");
    }
    const replySubject = await this.replies.subject(ctx, message);
    const engagement =
      resend && message.direction === "OUTBOUND"
        ? await this.engagement.read({
            tenantId: ctx.tenantId,
            workspaceId: ctx.workspaceId,
            providerMessageId: message.externalMessageId,
          })
        : undefined;
    const fresh = await this.policies.assert(ctx, mailboxId, "read");
    if (fresh.version !== policy.version) {
      throw new ForbiddenError("Mailbox access changed");
    }
    return { ...message, bcc: [], replySubject, engagement };
  }

  async messages(ctx: UseCaseContext, mailboxId: string) {
    const policy = await this.policies.assert(ctx, mailboxId, "read");
    const rows = await this.mailboxes.listMessages(ctx.tenantId, ctx.workspaceId, mailboxId);
    const fresh = await this.policies.assert(ctx, mailboxId, "read");
    if (fresh.version !== policy.version) {
      throw new ForbiddenError("Mailbox access changed");
    }
    return ListCrmMailboxMessagesSchema.parse({
      items: rows.slice(0, 50).map((row) => ({ ...row, bcc: [] })),
      hasMore: rows.length > 50,
    });
  }
}

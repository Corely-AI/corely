import { Inject, Injectable } from "@nestjs/common";
import type { CrmMailMessageDto, SendCrmMailboxMessageInput } from "@corely/contracts";
import {
  ForbiddenError,
  ValidationError,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { CrmMailboxOutreachService } from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MailboxPolicyService } from "./mailbox-policy.service";

const subjectFor = (subject: string | null | undefined) =>
  ("Re: " + (subject ?? "").replace(/^re:\s*/i, "").replace(/[\r\n]/g, " "))
    .trim()
    .slice(0, 300)
    .trimEnd();

@Injectable()
export class CrmMailboxReplyService {
  constructor(
    private readonly outreach: CrmMailboxOutreachService,
    private readonly policy: MailboxPolicyService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort
  ) {}

  async subject(ctx: UseCaseContext, message: CrmMailMessageDto) {
    if (message.direction !== "INBOUND" || !message.from?.email) {
      return undefined;
    }
    try {
      await this.policy.assert(ctx, message.mailboxId, "send");
      const mailbox = await this.mailboxes.findMailboxById(ctx.tenantId, message.mailboxId);
      const parent = await this.mailboxes.replyContext(
        ctx.tenantId,
        ctx.workspaceId,
        message.mailboxId,
        message.id
      );
      if (
        parent &&
        mailbox &&
        (mailbox.providerKind === "microsoft_graph_mail"
          ? parent.graphReplySafe
          : parent.internetMessageId)
      ) {
        return subjectFor(message.subject);
      }
    } catch (error) {
      if (!(error instanceof ForbiddenError)) {
        throw error;
      }
    }
    return undefined;
  }

  async resolve(
    ctx: UseCaseContext,
    input: SendCrmMailboxMessageInput,
    provider: string,
    tx?: TransactionContext
  ) {
    if (!input.replyActivityId) {
      return undefined;
    }
    if (!input.target || input.to.length !== 1 || input.cc?.length || input.bcc?.length) {
      throw new ValidationError("Reply to the sender on the same CRM record");
    }

    const { mailboxId, messageId } = await this.outreach.messageReference(
      ctx,
      input.replyActivityId
    );
    if (mailboxId !== input.mailboxId) {
      throw new ValidationError("Use the mailbox that received the reply");
    }
    await this.policy.assert(ctx, mailboxId, "read", tx);
    const message = await this.mailboxes.findMessageById(
      ctx.tenantId,
      ctx.workspaceId,
      mailboxId,
      messageId,
      tx
    );
    if (
      !message ||
      message.direction !== "INBOUND" ||
      message.from?.email.toLowerCase() !== input.to[0].toLowerCase() ||
      input.subject !== subjectFor(message.subject) ||
      (await this.outreach.existingLink(ctx, input.target, message, tx)) !== input.replyActivityId
    ) {
      throw new ValidationError("The reply must use the original sender, subject and CRM record");
    }
    const parent = await this.mailboxes.replyContext(
      ctx.tenantId,
      ctx.workspaceId,
      mailboxId,
      messageId,
      tx
    );
    if (
      !parent ||
      (provider === "microsoft_graph_mail" ? !parent.graphReplySafe : !parent.internetMessageId)
    ) {
      throw new ValidationError("The provider did not supply a reply identifier");
    }
    return parent;
  }
}

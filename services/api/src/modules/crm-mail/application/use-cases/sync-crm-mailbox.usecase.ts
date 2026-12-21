import { CrmMailboxOutreachService } from "../../../crm";
import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  NoopLogger,
  NotFoundError,
  ConflictError,
  ForbiddenError,
  RequireTenant,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ok,
} from "@corely/kernel";
import {
  SyncCrmMailboxInputSchema,
  type SyncCrmMailboxInput,
  type SyncCrmMailboxOutput,
} from "@corely/contracts";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MailboxPolicyService } from "../services/mailbox-policy.service";
import { CRM_EMAIL_INBOX_PORT, type EmailInboxPort } from "../ports/email-inbox.port";
import type { CrmNoReplyReminder } from "../../../crm";

const reminderSyncPages = 20;

@RequireTenant()
@Injectable()
export class SyncCrmMailboxUseCase extends BaseUseCase<SyncCrmMailboxInput, SyncCrmMailboxOutput> {
  constructor(
    @Inject(CRM_MAILBOX_REPOSITORY_PORT)
    private readonly repository: CrmMailboxRepositoryPort,
    @Inject(CRM_EMAIL_INBOX_PORT) private readonly inbox: EmailInboxPort,
    @Inject(MailboxPolicyService) private readonly policy: Pick<MailboxPolicyService, "assert">,
    @Inject(CrmMailboxOutreachService)
    private readonly outreach: Pick<CrmMailboxOutreachService, "recordReply" | "recordBounce">
  ) {
    super({ logger: new NoopLogger() });
  }

  protected validate(input: SyncCrmMailboxInput) {
    return SyncCrmMailboxInputSchema.parse(input);
  }

  protected async handle(
    input: SyncCrmMailboxInput,
    ctx: UseCaseContext
  ): Promise<Result<SyncCrmMailboxOutput, UseCaseError>> {
    const { persisted } = await this.syncPage(input, ctx);
    return ok({
      ...persisted,
      mailbox: { ...persisted.mailbox, syncCursor: null },
      messages: persisted.messages.map((message) => ({ ...message, bcc: [] })),
    });
  }

  async refreshReminder(reminder: CrmNoReplyReminder) {
    const { tenantId, workspaceId, messageId, sentAt, ownerUserId } = reminder;
    const mailboxId = await this.repository.findOutboundMailboxId(tenantId, workspaceId, messageId);
    const mailbox = mailboxId ? await this.repository.findMailboxById(tenantId, mailboxId) : null;
    if (!mailbox || mailbox.workspaceId !== workspaceId) {
      throw new NotFoundError("The outreach mailbox is unavailable");
    }
    if (mailbox.providerKind === "resend") {
      return;
    }

    // Keep this window separate from interactive synchronization so a reminder can
    // check its whole interval even if the user advanced the mailbox checkpoint.
    const ctx = { tenantId, workspaceId, userId: ownerUserId };
    const since = sentAt.toISOString();
    let cursor: string | null = null;
    const visited = new Set<string>();
    for (let page = 0; page < reminderSyncPages; page++) {
      const { sync } = await this.syncPage({ mailboxId, since, limit: 50 }, ctx, { cursor, since });
      if (!sync.hasMore) {
        return;
      }
      if (!sync.cursor || visited.has(sync.cursor)) {
        throw new ConflictError("Mailbox synchronization did not advance");
      }
      visited.add(sync.cursor);
      cursor = sync.cursor;
    }
    throw new ConflictError("Mailbox synchronization is incomplete");
  }

  private async syncPage(
    input: SyncCrmMailboxInput,
    ctx: UseCaseContext,
    window?: { cursor: string | null; since: string }
  ) {
    const policy = await this.policy.assert(ctx, input.mailboxId, "read");
    const mailbox = await this.repository.findMailboxById(ctx.tenantId!, input.mailboxId);
    if (!mailbox || mailbox.workspaceId !== ctx.workspaceId) {
      throw new NotFoundError("Mailbox not found", { mailboxId: input.mailboxId });
    }
    if (window && policy.syncSince && Date.parse(policy.syncSince) > Date.parse(window.since)) {
      throw new ForbiddenError("The approved mailbox history does not cover this reminder");
    }

    const expectedCursor = mailbox.syncCursor ?? null;
    const expectedSyncVersion = mailbox.syncVersion ?? 0;
    const sync = await this.inbox.syncMailbox({
      mailboxId: mailbox.id,
      connectionId: mailbox.integrationConnectionId,
      tenantId: ctx.tenantId!,
      providerKind: mailbox.providerKind,
      cursor: window ? window.cursor : expectedCursor,
      limit: input.limit,
      searchSince: window?.since,
      expectedConnectionFingerprint: policy.connectionFingerprint,
    });

    const currentPolicy = await this.policy.assert(ctx, input.mailboxId, "read");
    if (currentPolicy.version !== policy.version) {
      throw new ConflictError("Mailbox access changed; restart synchronization");
    }
    const since = Math.max(
      ...[input.since, policy.syncSince].flatMap((date) => (date ? [Date.parse(date)] : [0]))
    );
    const messages = since
      ? sync.messages.filter((message) => {
          const date = message.receivedAt ?? message.sentAt;
          return date && Date.parse(date) >= since;
        })
      : sync.messages;
    const tracksOutcomes = ["google_gmail", "microsoft_graph_mail"].includes(mailbox.providerKind);
    const persisted = await this.repository.upsertSyncedMessages({
      tenantId: ctx.tenantId!,
      workspaceId: mailbox.workspaceId,
      mailboxId: mailbox.id,
      messages,
      ...(window ? { preserveCheckpoint: true } : { expectedCursor, expectedSyncVersion }),
      cursor: sync.cursor ?? null,
      onBounce: tracksOutcomes
        ? (originalId, receivedAt, tx) =>
            this.outreach.recordBounce(
              { tenantId: mailbox.tenantId, workspaceId: mailbox.workspaceId },
              mailbox.id,
              originalId,
              receivedAt,
              tx
            )
        : undefined,
      onReply: tracksOutcomes
        ? (originalId, reply, tx) => this.outreach.recordReply(ctx, originalId, reply, tx)
        : undefined,
    });

    await this.policy.assert(ctx, input.mailboxId, "read");
    return { persisted, sync };
  }
}

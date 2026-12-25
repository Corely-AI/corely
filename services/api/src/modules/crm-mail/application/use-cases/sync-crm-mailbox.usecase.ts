import { CrmMailboxOutreachService } from "../../../crm";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ExternalServiceError } from "@corely/domain";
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
  type CrmNoReplyScanContinuation,
  type SyncCrmMailboxInput,
  type SyncCrmMailboxOutput,
} from "@corely/contracts";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MailboxPolicyService } from "../services/mailbox-policy.service";
import { CRM_EMAIL_INBOX_PORT, type EmailInboxPort } from "../ports/email-inbox.port";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import type { CrmNoReplyMailboxRefresh, CrmNoReplyReminder } from "../../../crm";

const reminderSyncPages = 20;

@RequireTenant()
@Injectable()
export class SyncCrmMailboxUseCase extends BaseUseCase<SyncCrmMailboxInput, SyncCrmMailboxOutput> {
  private readonly reminderLogger = new Logger(SyncCrmMailboxUseCase.name);

  constructor(
    @Inject(CRM_MAILBOX_REPOSITORY_PORT)
    private readonly repository: CrmMailboxRepositoryPort,
    @Inject(CRM_EMAIL_INBOX_PORT) private readonly inbox: EmailInboxPort,
    @Inject(MailboxPolicyService)
    private readonly policy: Pick<MailboxPolicyService, "assert" | "readsInbox">,
    @Inject(CrmMailboxOutreachService)
    private readonly outreach: Pick<CrmMailboxOutreachService, "recordReply" | "recordBounce">,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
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

  async refreshReminder(
    reminder: CrmNoReplyReminder,
    continuation?: CrmNoReplyScanContinuation
  ): Promise<CrmNoReplyMailboxRefresh> {
    const { tenantId, workspaceId, messageId, sentAt, ownerUserId } = reminder;
    let progress = continuation;
    const visited = new Set<string>();
    try {
      const mailboxId = await this.repository.findOutboundMailboxId(
        tenantId,
        workspaceId,
        messageId
      );
      const mailbox = mailboxId ? await this.repository.findMailboxById(tenantId, mailboxId) : null;
      if (!mailbox || mailbox.workspaceId !== workspaceId) {
        throw new NotFoundError("The outreach mailbox is unavailable");
      }
      // A send-only connection has no received mail to scan for a reply.
      if (!(await this.policy.readsInbox(tenantId, mailbox.integrationConnectionId))) {
        return { status: "complete", scanCompleted: false };
      }

      const ctx = { tenantId, workspaceId, userId: ownerUserId };
      const since = sentAt.toISOString();
      const attemptStartedAt = this.clock.now().toISOString();
      let resumed = Boolean(continuation?.cursor);
      for (let page = 0; page < reminderSyncPages; page++) {
        const { sync, policyVersion, cursor, searchSince } = await this.syncPage(
          { mailboxId: mailbox.id, since, limit: 50 },
          ctx,
          { continuation: progress, since }
        );
        if (progress?.policyVersion !== policyVersion) {
          visited.clear();
          resumed = false;
        }
        const startedAt = cursor && progress ? progress.startedAt : attemptStartedAt;
        if (!sync.hasMore) {
          if (!resumed) {
            return { status: "complete", scanCompleted: true };
          }
          // A saved provider token can represent the earlier inbox view. Check messages
          // that arrived while the historical scan was in progress before notifying.
          progress = { cursor: null, policyVersion, since: startedAt, startedAt: attemptStartedAt };
          visited.clear();
          resumed = false;
          continue;
        }
        if (!sync.cursor || sync.cursor === cursor || visited.has(sync.cursor)) {
          progress = undefined;
          throw new ConflictError("Mailbox synchronization did not advance");
        }
        visited.add(sync.cursor);
        progress = { cursor: sync.cursor, policyVersion, since: searchSince ?? since, startedAt };
      }
      return { status: "continue", continuation: progress };
    } catch (error) {
      // Providers can reject a saved page token after it expires. Restart the same window.
      const providerError = error instanceof ExternalServiceError ? (error.cause ?? error) : null;
      if (
        providerError instanceof ExternalServiceError &&
        (providerError.data?.status === 400 || providerError.data?.status === 410)
      ) {
        progress = undefined;
      }
      this.reminderLogger.warn(
        `Mailbox refresh deferred for outreach ${messageId} (${error instanceof Error ? error.name : "unknown error"})`
      );
      return { status: "retry", continuation: progress };
    }
  }

  private async syncPage(
    input: SyncCrmMailboxInput,
    ctx: UseCaseContext,
    window?: { continuation?: CrmNoReplyScanContinuation; since: string }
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
    const continuation =
      window?.continuation?.policyVersion === policy.version ? window.continuation : undefined;
    const searchSince = continuation?.since ?? window?.since;
    const cursor = window ? (continuation?.cursor ?? null) : expectedCursor;
    const sync = await this.inbox.syncMailbox({
      mailboxId: mailbox.id,
      connectionId: mailbox.integrationConnectionId,
      tenantId: ctx.tenantId!,
      providerKind: mailbox.providerKind,
      cursor,
      limit: input.limit,
      searchSince,
      expectedConnectionFingerprint: policy.connectionFingerprint,
    });

    const currentPolicy = await this.policy.assert(ctx, input.mailboxId, "read");
    if (currentPolicy.version !== policy.version) {
      throw new ConflictError("Mailbox access changed; restart synchronization");
    }
    const since = Math.max(
      ...[searchSince ?? input.since, policy.syncSince].flatMap((date) =>
        date ? [Date.parse(date)] : [0]
      )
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

    const finalPolicy = await this.policy.assert(ctx, input.mailboxId, "read");
    if (window && finalPolicy.version !== policy.version) {
      throw new ConflictError("Mailbox access changed; restart synchronization");
    }
    return { persisted, sync, policyVersion: policy.version, cursor, searchSince };
  }
}

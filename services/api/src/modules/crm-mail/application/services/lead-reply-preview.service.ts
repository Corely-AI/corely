import { Inject, Injectable } from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { EnvService } from "@corely/config";
import {
  LeadReplyPreviewSchema,
  type LeadReplyPreviewProof,
  type SendCrmMailboxMessageInput,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  isErr,
  NotFoundError,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CrmApplication,
  CrmJobAccessService,
  LEAD_BOARD_SIGNALS_PORT,
  type LeadBoardSignalsPort,
} from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { CrmMailboxReplyService } from "./crm-mailbox-reply.service";
import { MailboxPolicyService } from "./mailbox-policy.service";

const PREVIEW_TTL_MS = 5 * 60_000;
const permissions = [
  "crm.deals.read",
  "crm.activities.read",
  "crm.mail.read",
  "party.customers.read",
];

@Injectable()
export class LeadReplyPreviewService {
  constructor(
    private readonly env: EnvService,
    private readonly crm: CrmApplication,
    private readonly access: CrmJobAccessService,
    private readonly policies: MailboxPolicyService,
    private readonly replies: CrmMailboxReplyService,
    @Inject(LEAD_BOARD_SIGNALS_PORT) private readonly leads: LeadBoardSignalsPort,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  private async source(ctx: UseCaseContext, leadId: string) {
    const actor = await this.access.assert(ctx, permissions);
    const settings = await this.crm.getCrmAiSettings.execute(undefined, ctx);
    if (isErr(settings) || !settings.value.leadReplyAssistEnabled) {
      throw new ForbiddenError("Lead reply assist is disabled");
    }
    const candidates = await this.leads.outreachMailboxIds(
      actor.tenantId,
      actor.workspaceId,
      true,
      leadId
    );
    const readable = new Map<string, number>();
    for (const id of candidates) {
      try {
        const policy = await this.policies.assert(ctx, id, "read");
        readable.set(id, policy.version);
      } catch (error) {
        if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) {
          throw error;
        }
      }
    }
    if (candidates.length && !readable.size) {
      throw new ForbiddenError("No current reply is available");
    }
    const source = await this.leads.latestReply(actor.tenantId, actor.workspaceId, leadId, [
      ...readable.keys(),
    ]);
    if (!source || !["CONTACTED", "CONNECTED", "QUALIFIED"].includes(source.status)) {
      throw new NotFoundError("No current reply is available");
    }
    const policyVersion = readable.get(source.mailboxId);
    const message = await this.mailboxes.findMessageById(
      actor.tenantId,
      actor.workspaceId,
      source.mailboxId,
      source.messageId
    );
    if (!message?.from || message.direction !== "INBOUND" || !message.receivedAt) {
      throw new NotFoundError("No current reply is available");
    }
    const fresh = await this.policies.assert(ctx, source.mailboxId, "read");
    if (fresh.version !== policyVersion) {
      throw new ConflictError("Mailbox access changed; review the reply again");
    }
    const version = stableDigest({
      actor,
      leadId,
      source,
      policyVersion,
      message: {
        from: message.from,
        to: message.to,
        cc: message.cc,
        threadId: message.threadId,
        externalMessageId: message.externalMessageId,
        receivedAt: message.receivedAt,
        subject: message.subject,
        body: message.bodyPreview?.trim() || message.snippet?.trim(),
      },
    });
    return { source, message, sender: message.from.email, version };
  }

  private sign(version: string, expiresAt: string) {
    const secret = this.env.getValue("JWT_SECRET")?.trim() || process.env.JWT_ACCESS_SECRET?.trim();
    if (!secret) {
      throw new ForbiddenError("Reviewed actions are unavailable");
    }
    return createHmac("sha256", secret)
      .update(JSON.stringify(["crm-lead-reply-preview:v1", version, expiresAt]))
      .digest("hex");
  }

  async preview(ctx: UseCaseContext, leadId: string, language: string) {
    const current = await this.source(ctx, leadId);
    const body = (current.message.bodyPreview?.trim() || current.message.snippet?.trim())?.slice(
      0,
      8000
    );
    if (!body) {
      throw new NotFoundError("No current reply is available");
    }
    const result = await this.crm.summarizeCommunicationAi.summarizeLeadReply(body, ctx, language);
    const replySubject = await this.replies.subject(ctx, current.message);
    const fresh = await this.source(ctx, leadId);
    if (fresh.version !== current.version) {
      throw new ConflictError("The reply changed; review the current reply again");
    }
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();
    const suggestion = result.actionItems[0]?.details?.trim() || null;
    return LeadReplyPreviewSchema.parse({
      activityId: current.source.activityId,
      mailboxId: current.source.mailboxId,
      at: current.source.activityAt.toISOString(),
      retrievedAt: now.toISOString(),
      sender: current.sender,
      subject: current.message.subject ?? null,
      summary: result.summary,
      confidence: result.confidence,
      suggestion,
      review: { expiresAt, proof: this.sign(current.version, expiresAt) },
      canReply: !!suggestion && !!replySubject,
      ...(replySubject ? { replySubject } : {}),
    });
  }

  async verify(ctx: UseCaseContext, leadId: string, preview: LeadReplyPreviewProof) {
    if (Date.parse(preview.expiresAt) <= this.clock.now().getTime()) {
      throw new ConflictError("The reply preview expired; review the current reply again");
    }
    const current = await this.source(ctx, leadId);
    const expected = this.sign(current.version, preview.expiresAt);
    if (!timingSafeEqual(Buffer.from(preview.proof, "hex"), Buffer.from(expected, "hex"))) {
      throw new ConflictError("The reply changed; review the current reply again");
    }
    return current;
  }

  async assertDelivery(ctx: UseCaseContext, input: SendCrmMailboxMessageInput) {
    if (!input.leadReplyPreview) {
      return;
    }
    if (input.target?.type !== "lead" || !input.replyActivityId) {
      throw new ForbiddenError("A reviewed lead reply is required");
    }
    const current = await this.verify(ctx, input.target.id, input.leadReplyPreview);
    if (
      input.replyActivityId !== current.source.activityId ||
      input.mailboxId !== current.source.mailboxId ||
      input.to.length !== 1 ||
      input.to[0].toLowerCase() !== current.sender.toLowerCase() ||
      input.cc?.length ||
      input.bcc?.length
    ) {
      throw new ForbiddenError("Reply to the sender on the same lead");
    }
  }
}

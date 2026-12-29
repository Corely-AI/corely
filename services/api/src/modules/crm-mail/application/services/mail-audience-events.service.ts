import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { CrmMailBatchRecipientStatus } from "@corely/contracts";
import { UNIT_OF_WORK, type UnitOfWorkPort } from "@corely/kernel";
import { CrmAudienceService } from "../../../crm";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  MAIL_BATCH_REPOSITORY,
  type MailBatchRepositoryPort,
} from "../ports/mail-batch-repository.port";
import { ResendOutreachRepliesService } from "./resend-outreach-replies.service";
import { OutreachDeliveryEventsService } from "./outreach-delivery-events.service";
import { OutreachEngagementService } from "./outreach-engagement.service";
import { UnsubscribeLinkService } from "./unsubscribe-link.service";

const tagValue = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
const ResendEventSchema = z.object({
  type: z.string(),
  created_at: z.string().datetime({ offset: true }).optional().catch(undefined),
  data: z.object({
    email_id: z.string().min(1).max(255),
    message_id: z.string().min(1).max(1000).optional(),
    to: z.array(z.string()).max(100).catch([]),
    bounce: z.object({ type: z.string().optional() }).passthrough().optional().catch(undefined),
    click: z
      .object({
        link: z.string().max(4096).optional(),
        timestamp: z.string().datetime({ offset: true }).optional(),
      })
      .optional()
      .catch(undefined),
    tags: z
      .object({
        crm_tenant: tagValue.optional(),
        crm_workspace: tagValue.optional(),
        crm_batch_recipient: tagValue.optional(),
        crm_outreach: z.literal("true").optional(),
      })
      .passthrough()
      .nullish()
      .catch(undefined),
  }),
});

const transitions: Record<
  string,
  { status: CrmMailBatchRecipientStatus; from: CrmMailBatchRecipientStatus[] }
> = {
  "email.delivered": { status: "DELIVERED", from: ["SENT"] },
  "email.bounced": { status: "BOUNCED", from: ["SENT", "DELIVERED"] },
  "email.complained": { status: "COMPLAINED", from: ["SENT", "DELIVERED"] },
};

/** A temporary bounce is not a reason to stop mailing an address. */
const isHardBounce = (bounceType: string | undefined) =>
  !bounceType || !/transient|temporary|soft|undetermined/i.test(bounceType);

const clickDomain = (link: string | undefined) => {
  const parsed = link ? URL.parse(link) : null;
  return parsed && (parsed.protocol === "https:" || parsed.protocol === "http:")
    ? parsed.hostname
    : null;
};

/**
 * Opt-outs and provider delivery events for CRM mail. Hard bounces, complaints and
 * unsubscribes go on the workspace suppression list, so every later CRM send refuses them.
 */
@Injectable()
export class MailAudienceEventsService {
  constructor(
    private readonly audience: CrmAudienceService,
    private readonly links: UnsubscribeLinkService,
    private readonly delivery: OutreachDeliveryEventsService,
    private readonly engagement: OutreachEngagementService,
    private readonly replies: ResendOutreachRepliesService,
    @Inject(MAIL_BATCH_REPOSITORY) private readonly batches: MailBatchRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Whether the token is a valid unsubscribe link, without acting on it. */
  canUnsubscribe(token: string) {
    return this.links.read(token) !== null;
  }

  async unsubscribe(token: string): Promise<"unsubscribed" | "invalid"> {
    const target = this.links.read(token);
    if (!target) {
      return "invalid";
    }
    const scope = { tenantId: target.tenantId, workspaceId: target.workspaceId };
    await this.uow.withinTransaction(async (tx) => {
      await this.audience.suppressFromEvent(
        scope,
        target.email,
        "UNSUBSCRIBED",
        "unsubscribe-link",
        tx
      );
      if (target.recipientId) {
        await this.batches.updateRecipient(
          scope,
          target.recipientId,
          { status: "UNSUBSCRIBED", lastEventAt: this.clock.now() },
          ["SENT", "DELIVERED"],
          tx
        );
      }
    });
    return "unsubscribed";
  }

  /** Handles a signature-verified Resend event. Events for other mail are ignored. */
  async recordResendEvent(verified: unknown, eventId?: string): Promise<"recorded" | "ignored"> {
    const parsed = ResendEventSchema.safeParse(verified);
    if (!parsed.success) {
      return "ignored";
    }
    const { type, data } = parsed.data;
    if (type === "email.received") {
      return this.replies.record(data.email_id, data.to);
    }
    if (type === "email.opened" || type === "email.clicked") {
      const {
        crm_tenant: tenantId,
        crm_workspace: workspaceId,
        crm_outreach: outreach,
      } = data.tags ?? {};
      const timestamp =
        (type === "email.clicked" ? data.click?.timestamp : undefined) ?? parsed.data.created_at;
      if (
        !eventId ||
        eventId.length > 255 ||
        !outreach ||
        !tenantId ||
        !workspaceId ||
        !timestamp
      ) {
        return "ignored";
      }
      const event = { id: eventId, at: new Date(timestamp).toISOString() };
      await this.engagement.record(
        { tenantId, workspaceId, providerMessageId: data.email_id },
        type === "email.opened"
          ? { ...event, kind: "open" }
          : { ...event, kind: "click", domain: clickDomain(data.click?.link) }
      );
      return "recorded";
    }
    const result = await this.recordDelivery(type, data);
    const messageId = data.message_id;
    if (
      data.tags?.crm_outreach &&
      data.tags.crm_tenant &&
      data.tags.crm_workspace &&
      messageId &&
      (type === "email.sent" || type === "email.delivered" || type === "email.bounced")
    ) {
      const scope = { tenantId: data.tags.crm_tenant, workspaceId: data.tags.crm_workspace };
      const pending = await this.uow.withinTransaction((tx) =>
        this.delivery.bindReply(scope, messageId, data.email_id, tx)
      );
      await this.replies.replay(scope, pending);
    }
    return result;
  }

  private async recordDelivery(
    type: z.infer<typeof ResendEventSchema>["type"],
    data: z.infer<typeof ResendEventSchema>["data"]
  ): Promise<"recorded" | "ignored"> {
    if (!Object.hasOwn(transitions, type)) {
      return "ignored";
    }
    const transition = transitions[type];
    const suppression =
      type === "email.complained"
        ? ("COMPLAINT" as const)
        : type === "email.bounced" && isHardBounce(data.bounce?.type)
          ? ("HARD_BOUNCE" as const)
          : null;

    const recipient = await this.batches.findRecipientByProviderMessageId(data.email_id);
    if (recipient) {
      const tagged = data.tags?.crm_batch_recipient;
      if (tagged && tagged !== recipient.id) {
        return "ignored";
      }
      const scope = { tenantId: recipient.tenantId, workspaceId: recipient.workspaceId };
      await this.uow.withinTransaction(async (tx) => {
        await this.batches.updateRecipient(
          scope,
          recipient.id,
          { status: transition.status, lastEventAt: this.clock.now() },
          transition.from,
          tx
        );
        if (suppression && recipient.email) {
          await this.audience.suppressFromEvent(
            scope,
            recipient.email,
            suppression,
            "resend:" + type,
            tx
          );
        }
      });
      return "recorded";
    }

    // A single CRM message: its tags name the workspace. Only a message with one recipient
    // tells us which address bounced.
    const tenantId = data.tags?.crm_tenant,
      workspaceId = data.tags?.crm_workspace;
    const outreach =
      data.tags?.crm_outreach &&
      tenantId &&
      workspaceId &&
      (type === "email.delivered" || type === "email.bounced");
    if (outreach) {
      await this.uow.withinTransaction((tx) =>
        this.delivery.record(
          { tenantId, workspaceId },
          data.email_id,
          type === "email.delivered" ? "DELIVERED" : "FAILED",
          this.clock.now(),
          tx
        )
      );
    }
    if (!suppression || !tenantId || !workspaceId || data.to.length !== 1) {
      return outreach ? "recorded" : "ignored";
    }
    const email = z.string().email().safeParse(data.to[0].trim());
    if (!email.success) {
      return "ignored";
    }
    await this.uow.withinTransaction((tx) =>
      this.audience.suppressFromEvent(
        { tenantId, workspaceId },
        email.data,
        suppression,
        "resend:" + type,
        tx
      )
    );
    return "recorded";
  }
}

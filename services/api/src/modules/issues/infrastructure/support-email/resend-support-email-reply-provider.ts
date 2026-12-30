import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { ResendEmailSenderAdapter } from "@corely/email";
import type { SendEmailRequest } from "@corely/kernel";
import { Resend } from "resend";
import { z } from "zod";
import type {
  SupportEmailDeliveryEvent,
  SupportEmailReplyIdentity,
  SupportEmailReplyProvider,
} from "../../application/support-email/support-email-reply.port";

const identitySchema = z.object({
  tenantId: z.string().min(1),
  workspaceId: z.string().min(1),
  from: z.string().email(),
  replyTo: z.string().email(),
});
const addresses = z.object({
  from: z.string(),
  to: z.array(z.string()),
  message_id: z.string().nullish(),
});
const retrieved = addresses.extend({ id: z.string().min(1), last_event: z.string() });
const statuses = new Map<string, SupportEmailDeliveryEvent["status"]>([
  ["sent", "accepted"],
  ["delivered", "delivered"],
  ["opened", "delivered"],
  ["clicked", "delivered"],
  ["failed", "failed"],
  ["suppressed", "failed"],
  ["bounced", "bounced"],
  ["complained", "complained"],
  ["delivery_delayed", "delayed"],
]);

export const parseSupportReplyEvent = (input: unknown, tag: string) => {
  const parsed = z
    .object({
      type: z.string(),
      created_at: z.string().datetime({ offset: true }).optional(),
      data: addresses.extend({ email_id: z.string().min(1), tags: z.record(z.string()) }),
    })
    .safeParse(input);
  if (!parsed.success || !parsed.data.type.startsWith("email.")) {
    return null;
  }
  const { type, data } = parsed.data;
  const id = data.tags[tag];
  const status = statuses.get(type.slice(6));
  if (!id || !/^[0-9a-f]{64}$/.test(id) || !status) {
    return null;
  }
  return {
    id,
    event: {
      providerId: data.email_id,
      from: data.from,
      to: data.to,
      messageId: data.message_id ?? undefined,
      occurredAt: parsed.data.created_at,
      status,
    },
  };
};

@Injectable()
export class ResendSupportEmailReplyProvider implements SupportEmailReplyProvider {
  readonly identity: SupportEmailReplyIdentity | null;
  readonly dispatchEnabled: boolean;
  readonly lookupEnabled: boolean;
  private readonly resend: Resend | null;
  private readonly sender: ResendEmailSenderAdapter | null;

  constructor(env: EnvService) {
    const identity = identitySchema.safeParse({
      tenantId: env.getValue("SUPPORT_EMAIL_OUTBOUND_TENANT_ID"),
      workspaceId: env.getValue("SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID"),
      from: env.getValue("SUPPORT_EMAIL_OUTBOUND_FROM"),
      replyTo: env.getValue("SUPPORT_EMAIL_OUTBOUND_REPLY_TO"),
    });
    const apiKey = env.getValue("SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY");
    const lookupKey = env.getValue("SUPPORT_EMAIL_OUTBOUND_LOOKUP_API_KEY");
    this.identity = identity.success
      ? {
          tenantId: identity.data.tenantId,
          workspaceId: identity.data.workspaceId,
          from: identity.data.from,
          replyTo: identity.data.replyTo,
        }
      : null;
    this.resend = lookupKey ? new Resend(lookupKey) : null;
    this.lookupEnabled = Boolean(this.resend);
    this.sender =
      apiKey && this.identity
        ? new ResendEmailSenderAdapter({ apiKey, fromAddress: this.identity.from })
        : null;
    this.dispatchEnabled =
      env.getValue("SUPPORT_EMAIL_OUTBOUND_ENABLED") === "true" &&
      Boolean(this.sender && env.getValue("SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET"));
  }

  sendEmail(request: SendEmailRequest) {
    if (!this.sender || !this.dispatchEnabled) {
      throw new ServiceUnavailableException("Support reply dispatch is paused");
    }
    return this.sender.sendEmail(request);
  }

  async lookup(providerId: string): Promise<SupportEmailDeliveryEvent | null> {
    if (!this.resend) {
      return null;
    }
    const { data, error } = await this.resend.emails.get(providerId);
    const result = retrieved.safeParse(data);
    if (error || !result.success || result.data.id !== providerId) {
      return null;
    }
    const status = statuses.get(result.data.last_event);
    return status
      ? {
          providerId,
          from: result.data.from,
          to: result.data.to,
          messageId: result.data.message_id ?? undefined,
          status,
        }
      : null;
  }
}

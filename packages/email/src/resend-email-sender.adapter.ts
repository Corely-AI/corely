import { Resend } from "resend";
import {
  type EmailSenderPort,
  type SendEmailRequest,
  type SendEmailResponse,
} from "@corely/kernel";

export type ResendConfig = {
  apiKey: string;
  fromAddress?: string;
  replyTo?: string;
};

const displayNameControlCharacters = new RegExp("[\\p{Cc}\\p{Cf}]+", "gu");

export class ResendEmailSenderAdapter implements EmailSenderPort {
  private readonly resend: Resend;
  private readonly fromAddress: string;
  private readonly replyTo: string | undefined;

  constructor(config: ResendConfig) {
    if (!config.apiKey) {
      throw new Error("Resend API key is required");
    }
    this.resend = new Resend(config.apiKey);
    this.fromAddress = config.fromAddress ?? "Notifications <notifications@example.com>";
    this.replyTo = config.replyTo;
  }

  async sendEmail(request: SendEmailRequest): Promise<SendEmailResponse> {
    const emailOptions: any = {
      from: this.formatFrom(request.fromName),
      to: request.to,
      subject: request.subject,
      html: request.html,
      text: request.text,
    };

    if (request.cc?.length) {
      emailOptions.cc = request.cc;
    }
    if (request.bcc?.length) {
      emailOptions.bcc = request.bcc;
    }
    if (request.replyTo || this.replyTo) {
      emailOptions.replyTo = request.replyTo ?? this.replyTo;
    }
    if (request.headers) {
      emailOptions.headers = request.headers;
    }
    if (request.tags?.length) {
      emailOptions.tags = request.tags;
    }
    if (request.attachments?.length) {
      emailOptions.attachments = request.attachments.map(
        (att: NonNullable<SendEmailRequest["attachments"]>[number]) => ({
          filename: att.filename,
          path: att.path,
          content: att.content,
          contentType: att.mimeType,
        })
      );
    }

    const sendOptions = request.idempotencyKey
      ? { idempotencyKey: request.idempotencyKey }
      : undefined;
    const { data, error } = await this.resend.emails.send(emailOptions, sendOptions);

    if (error) {
      throw new Error(`Resend API error: ${error.message}`);
    }
    if (!data?.id) {
      throw new Error("Resend API did not return an email ID");
    }

    return { provider: "resend", providerMessageId: data.id };
  }

  private formatFrom(name?: string): string {
    const displayName = name?.replace(displayNameControlCharacters, " ").trim();
    if (!displayName) {
      return this.fromAddress;
    }

    const mailbox = (this.fromAddress.match(/<([^<>]+)>\s*$/)?.[1] ?? this.fromAddress).trim();
    const quotedName = displayName.replace(/["\\]/g, "\\$&");
    return `"${quotedName}" <${mailbox}>`;
  }
}

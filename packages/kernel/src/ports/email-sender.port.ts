export type EmailAttachment = {
  filename: string;
  path?: string;
  content?: Buffer;
  mimeType?: string;
};

export type SendEmailRequest = {
  tenantId: string;
  fromName?: string;
  to: string[];
  cc?: string[] | undefined;
  bcc?: string[] | undefined;
  subject: string;
  html?: string;
  text?: string;
  attachments?: EmailAttachment[];
  replyTo?: string | undefined;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string | undefined;
};

export type SendEmailResponse = {
  provider: string;
  providerMessageId: string;
};

export interface EmailSenderPort {
  sendEmail(request: SendEmailRequest): Promise<SendEmailResponse>;
}

/** The provider explicitly rejected this individual request before accepting the mail. */
export class EmailSendRejectedError extends Error {}

export { EMAIL_SENDER_PORT } from "../tokens";

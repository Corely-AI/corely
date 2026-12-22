export interface EmailSendOptions {
  /**
   * Called right before the message is handed to the mail provider. When `send` fails before this
   * was called, nothing was submitted (for example a token refresh failed) and the delivery may be
   * retried under the same key.
   */
  onSubmit?: () => void;
}

export interface EmailSendPort {
  send(
    input: {
      mailboxId: string;
      connectionId: string;
      tenantId: string;
      providerKind: string;
      to: string[];
      cc?: string[];
      bcc?: string[];
      subject: string;
      html?: string;
      text?: string;
      from?: string;
      replyTo?: string;
      replyMessageId?: string;
      replyThreadId?: string;
      idempotencyKey?: string;
      expectedConnectionFingerprint?: string;
      /** Extra message headers, such as List-Unsubscribe. Providers that refuse them drop them. */
      headers?: Record<string, string>;
      /** Provider tags that come back on delivery webhooks (Resend only). */
      tags?: Array<{ name: string; value: string }>;
    },
    options?: EmailSendOptions
  ): Promise<{ providerMessageId?: string; providerThreadId?: string }>;
}

export const CRM_EMAIL_SEND_PORT = "crm-mail/email-send-port";

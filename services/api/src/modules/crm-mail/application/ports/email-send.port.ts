export interface EmailSendPort {
  send(input: {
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
    idempotencyKey?: string;
    expectedConnectionFingerprint?: string;
    /** Extra message headers, such as List-Unsubscribe. Providers that refuse them drop them. */
    headers?: Record<string, string>;
    /** Provider tags that come back on delivery webhooks (Resend only). */
    tags?: Array<{ name: string; value: string }>;
  }): Promise<{ providerMessageId?: string }>;
}

export const CRM_EMAIL_SEND_PORT = "crm-mail/email-send-port";

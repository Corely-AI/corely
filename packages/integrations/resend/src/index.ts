import { IntegrationsHttpClient, humanReplyReference } from "@corely/integrations-core";

export interface ResendMailSendInput {
  apiKey: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
}

export class ResendMailClient {
  private readonly client: IntegrationsHttpClient;

  constructor(options?: { baseUrl?: string; timeoutMs?: number }) {
    this.client = new IntegrationsHttpClient({
      baseUrl: options?.baseUrl ?? "https://api.resend.com",
      provider: "resend",
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
  }

  async getReceived(input: { apiKey: string; id: string }) {
    const message = await this.client.request<{
      id: string;
      from: string;
      message_id?: string;
      to: string[];
      subject: string;
      created_at: string;
      headers?: Record<string, string>;
      authentication?: { dmarc?: string } | null;
      text?: string | null;
    }>({
      path: "/emails/receiving/" + encodeURIComponent(input.id),
      query: { html_format: "cid" },
      method: "GET",
      headers: { Authorization: `Bearer ${input.apiKey}` },
    });
    const headers = new Map(
      Object.entries(message.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
    );
    return {
      id: message.id,
      internetMessageId: message.message_id ?? headers.get("message-id"),
      from: message.from,
      to: message.to,
      subject: message.subject,
      receivedAt: message.created_at,
      preview: message.text?.slice(0, 2000),
      replyTo: message.authentication?.dmarc === "fail" ? undefined : humanReplyReference(headers),
    };
  }

  async sendMail(input: ResendMailSendInput): Promise<{ providerMessageId: string }> {
    const response = await this.client.request<{ id: string }>({
      path: "/emails",
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: {
        from: input.from,
        to: input.to,
        cc: input.cc,
        bcc: input.bcc,
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
        ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
        ...(input.tags?.length ? { tags: input.tags } : {}),
      },
    });

    return { providerMessageId: response.id };
  }
}

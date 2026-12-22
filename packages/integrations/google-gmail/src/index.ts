import {
  type EmailSyncResult,
  IntegrationsHttpClient,
  humanReplyReference,
  isDeliveryReport,
  readDeliveryFailure,
  type NormalizedEmailAddress,
  type NormalizedEmailMessage,
} from "@corely/integrations-core";
import { Buffer } from "node:buffer";

/** Headers kept for synced messages. */
export const GMAIL_METADATA_HEADERS = [
  "From",
  "To",
  "Cc",
  "Bcc",
  "Subject",
  "Date",
  "In-Reply-To",
  "Message-ID",
  "Auto-Submitted",
  "Precedence",
  "List-Id",
  "Return-Path",
  "Content-Type",
] as const;

interface GmailListResponse {
  messages?: Array<{ id: string; threadId: string }>;
  nextPageToken?: string;
  historyId?: string;
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailMessageResponse {
  id: string;
  labelIds?: string[];
  threadId?: string;
  snippet?: string;
  internalDate?: string;
  raw?: string;
  payload?: {
    headers?: GmailHeader[];
    body?: {
      data?: string;
    };
    parts?: Array<{
      mimeType?: string;
      body?: { data?: string };
    }>;
  };
}

export interface GmailSendInput {
  accessToken: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  /** Extra headers such as List-Unsubscribe. Names and values must be single-line. */
  headers?: Record<string, string>;
  threadId?: string;
}

export interface GmailSyncInput {
  accessToken: string;
  pageToken?: string;
  maxResults?: number;
  query?: string;
}

export class GoogleGmailClient {
  private readonly client: IntegrationsHttpClient;

  constructor(options?: { baseUrl?: string; timeoutMs?: number }) {
    this.client = new IntegrationsHttpClient({
      baseUrl: options?.baseUrl ?? "https://gmail.googleapis.com",
      provider: "google_gmail",
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
  }

  async sendMail(
    input: GmailSendInput
  ): Promise<{ providerMessageId: string; providerThreadId?: string }> {
    const raw = this.encodeRawMessage(input);
    const response = await this.client.request<{ id: string; threadId?: string }>({
      path: "/gmail/v1/users/me/messages/send",
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      body: {
        raw,
        ...(input.threadId ? { threadId: input.threadId } : {}),
      },
    });

    return {
      providerMessageId: response.id,
      ...(response.threadId !== undefined ? { providerThreadId: response.threadId } : {}),
    };
  }

  async syncMailbox(input: GmailSyncInput): Promise<EmailSyncResult> {
    const list = await this.client.request<GmailListResponse>({
      path: "/gmail/v1/users/me/messages",
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      query: {
        maxResults: input.maxResults ?? 50,
        pageToken: input.pageToken,
        q: input.query,
      },
    });

    const messages = await Promise.all(
      (list.messages ?? []).map(async (messageRef: { id: string; threadId: string }) => {
        const message = await this.client.request<GmailMessageResponse>({
          path: `/gmail/v1/users/me/messages/${encodeURIComponent(messageRef.id)}`,
          method: "GET",
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
          },
          query: {
            format: "metadata",
            // Gmail reads one header name per metadataHeaders parameter.
            metadataHeaders: GMAIL_METADATA_HEADERS,
          },
        });
        const headers = new Map(
          (message.payload?.headers ?? []).map(({ name, value }) => [name.toLowerCase(), value])
        );
        const normalized = this.normalizeMessage(message, headers);
        const reference = humanReplyReference(headers);
        if (isDeliveryReport(headers.get("content-type"))) {
          const failure = await this.deliveryFailure(input.accessToken, message.id);
          if (failure) {
            normalized.deliveryFailure = failure;
          }
        } else if (reference && !message.labelIds?.includes("SENT")) {
          const parent = await this.findSentExternalId(input.accessToken, reference);
          if (parent) {
            normalized.replyKind = "human";
            normalized.replyToExternalId = parent;
          }
        }
        return normalized;
      })
    );

    return {
      messages,
      cursor: list.nextPageToken ?? list.historyId ?? null,
      hasMore: !!list.nextPageToken,
    };
  }

  private async deliveryFailure(accessToken: string, id: string) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const message = await this.client.request<GmailMessageResponse>({
      path: `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`,
      headers,
      query: { format: "raw" },
    });
    const failure = message.raw
      ? readDeliveryFailure(Buffer.from(message.raw, "base64url").toString("utf8"))
      : undefined;
    if (!failure) {
      return undefined;
    }

    const originalExternalId = await this.findSentExternalId(accessToken, failure.messageId);
    return originalExternalId ? { originalExternalId, recipients: failure.recipients } : undefined;
  }

  private async findSentExternalId(accessToken: string, messageId: string) {
    if (messageId.length > 998 || !/^<[^<>\s"@]+@[^<>\s"@]+>$/.test(messageId)) {
      return undefined;
    }
    const headers = { Authorization: `Bearer ${accessToken}` };
    const sent = await this.client.request<GmailListResponse>({
      path: "/gmail/v1/users/me/messages",
      headers,
      query: { labelIds: "SENT", q: `rfc822msgid:${messageId}`, maxResults: 2 },
    });
    const matches = sent.messages ?? [];
    if (matches.length !== 1 || sent.nextPageToken) {
      return undefined;
    }
    const original = await this.client.request<GmailMessageResponse>({
      path: `/gmail/v1/users/me/messages/${encodeURIComponent(matches[0].id)}`,
      headers,
      query: { format: "metadata", metadataHeaders: "Message-ID" },
    });
    const originalId = original.payload?.headers?.find(
      ({ name }) => name.toLowerCase() === "message-id"
    )?.value;
    return originalId?.trim() === messageId ? matches[0].id : undefined;
  }

  private encodeRawMessage(input: GmailSendInput): string {
    const lines: string[] = [];
    lines.push(`To: ${input.to.join(", ")}`);
    if (input.cc?.length) {
      lines.push(`Cc: ${input.cc.join(", ")}`);
    }
    if (input.bcc?.length) {
      lines.push(`Bcc: ${input.bcc.join(", ")}`);
    }
    lines.push(`Subject: ${input.subject}`);
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (/^[A-Za-z0-9-]+$/.test(name) && !/[\r\n]/.test(value)) {
        lines.push(`${name}: ${value}`);
      }
    }

    if (input.html) {
      lines.push('Content-Type: text/html; charset="UTF-8"');
      lines.push("");
      lines.push(input.html);
    } else {
      lines.push('Content-Type: text/plain; charset="UTF-8"');
      lines.push("");
      lines.push(input.text ?? "");
    }

    const raw = lines.join("\r\n");
    return Buffer.from(raw)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  private normalizeMessage(
    message: GmailMessageResponse,
    headers: ReadonlyMap<string, string>
  ): NormalizedEmailMessage {
    const internetMessageId = headers.get("message-id");

    return {
      externalId: message.id,
      ...(internetMessageId ? { internetMessageId } : {}),
      replyKind: "automated",
      threadId: message.threadId ?? null,
      from: this.parseSingleAddress(headers.get("from")),
      to: this.parseAddressList(headers.get("to")),
      cc: this.parseAddressList(headers.get("cc")),
      bcc: this.parseAddressList(headers.get("bcc")),
      subject: headers.get("subject") ?? "",
      snippet: message.snippet ?? null,
      bodyPreview: message.snippet ?? null,
      sentAt: headers.get("date") ?? null,
      receivedAt: message.internalDate
        ? new Date(Number(message.internalDate)).toISOString()
        : null,
    };
  }

  private parseSingleAddress(value?: string): NormalizedEmailAddress | null {
    const parsed = this.parseAddressList(value);
    return parsed[0] ?? null;
  }

  private parseAddressList(value?: string): NormalizedEmailAddress[] {
    if (!value) {
      return [];
    }

    const addresses: string[] = [];
    let start = 0;
    let quoted = false;
    let angle = false;
    let comments = 0;
    for (let index = 0; index < value.length; index++) {
      const character = value[index];
      if (character === "\\" && (quoted || comments)) {
        index++;
      } else if (character === '"' && !comments) {
        quoted = !quoted;
      } else if (!quoted && character === "(") {
        comments++;
      } else if (!quoted && character === ")" && comments) {
        comments--;
      } else if (!quoted && !comments) {
        if (character === "<") {
          angle = true;
        } else if (character === ">") {
          angle = false;
        } else if (character === "," && !angle) {
          addresses.push(value.slice(start, index));
          start = index + 1;
        }
      }
    }
    addresses.push(value.slice(start));
    return addresses
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((part) => {
        const match = part.match(/^(.*)<([^>]+)>$/);
        if (match) {
          return {
            name: match[1].trim().replace(/^"|"$/g, "") || null,
            email: match[2].trim(),
          };
        }
        return { name: null, email: part };
      });
  }
}

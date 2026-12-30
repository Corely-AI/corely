import { Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { CustomerSupportContactSchema } from "@corely/contracts";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { ResendAttachmentAdapter } from "../../../../shared/inbound-email/resend-attachment.adapter";
import type {
  SupportEmailPayload,
  SupportEmailProvider,
} from "../../application/support-email/support-email-inbox.port";
import { canonicalSupportMessageId } from "../../domain/support-email-thread";

const maxResponseBytes = 2 * 1024 * 1024;
const receivingEmail = z.object({
  object: z.literal("email"),
  id: z.string().uuid(),
  from: z.string().max(512),
  created_at: z.string().datetime({ offset: true }),
  subject: z.string().nullish(),
  text: z.string().nullish(),
  html: z.string().nullish(),
  headers: z.record(z.string()).nullish(),
  message_id: z.string().nullish(),
  authentication: z.object({ dmarc: z.string() }).nullish(),
  attachments: z
    .array(
      z.object({
        id: z.string().uuid(),
        filename: z.string().nullish(),
        size: z.number().int().nonnegative(),
        content_type: z.string(),
        content_id: z.string().nullish(),
        content_disposition: z.string().nullish(),
      })
    )
    .default([]),
});

export function normalizeSupportEmail(raw: unknown, emailId: string): SupportEmailPayload {
  const parsed = receivingEmail.safeParse(raw);
  if (!parsed.success || parsed.data.id !== emailId) {
    throw new Error("Invalid support email from provider");
  }
  const data = parsed.data;
  const headers = new Map(
    Object.entries(data.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  );
  const from = mailbox(data.from);
  const headerFrom = headers.get("from");
  const senderVerified = Boolean(
    from &&
    data.authentication?.dmarc === "pass" &&
    (headerFrom === undefined || mailbox(headerFrom)?.email === from.email)
  );
  const automatic = headers.get("auto-submitted")?.split(";")[0].trim().toLowerCase();
  const references = [headers.get("in-reply-to"), headers.get("references")].filter(
    (value): value is string => Boolean(value?.trim())
  );
  const body = data.text?.trim() || plainText(data.html ?? "");

  return {
    from,
    senderVerified,
    sentAt: new Date(data.created_at).toISOString(),
    subject: stripControls(data.subject ?? "")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 160),
    body: stripControls(body).slice(0, 20_000),
    messageId: data.message_id ? canonicalSupportMessageId(data.message_id) : null,
    referenced: references.length > 0,
    references: [
      ...new Set(
        references
          .flatMap((header) =>
            [...header.slice(0, 16_000).matchAll(/<[^<>]+>/g)].map(([token]) =>
              canonicalSupportMessageId(token)
            )
          )
          .filter((token): token is string => token !== null)
      ),
    ].slice(0, 50),
    quarantineReason:
      automatic && automatic !== "no"
        ? "AUTOMATED_MESSAGE"
        : headers.get("x-spam-flag")?.trim().toLowerCase() === "yes"
          ? "SPAM_CLASSIFIED"
          : senderVerified
            ? null
            : "SENDER_UNVERIFIED",
    attachments: data.attachments.slice(0, 20).map((attachment) => ({
      id: attachment.id,
      filename:
        stripControls(attachment.filename ?? "")
          .replace(/[\\/]/g, "_")
          .trim()
          .slice(0, 150) || "screenshot",
      contentType: attachment.content_type.split(";")[0].trim().toLowerCase(),
      size: attachment.size,
      inline:
        attachment.content_disposition?.toLowerCase() === "inline" ||
        (Boolean(attachment.content_id) && attachment.content_disposition !== "attachment"),
    })),
  };
}

function stripControls(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\p{Cc}/gu, (value) => (value === "\n" || value === "\t" ? value : ""));
}

function mailbox(value: string) {
  const display = /^([^<>]*)<([^<>]+)>\s*$/.exec(value);
  const address = (display?.[2] ?? value).trim();
  const domainStart = address.lastIndexOf("@") + 1;
  const email = address.slice(0, domainStart) + address.slice(domainStart).toLowerCase();
  const name = display?.[1].trim().replace(/^"|"$/g, "");
  const parsed = CustomerSupportContactSchema.safeParse({
    email,
    ...(name ? { name: stripControls(name).trim().slice(0, 160) } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function plainText(html: string) {
  return sanitizeHtml(html.replace(/<\/(?:div|p|li|h[1-6]|tr)>|<br\s*\/?>/gi, "\n"), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) =>
      entity === "&amp;"
        ? "&"
        : ({
            "&lt;": "<",
            "&gt;": ">",
            "&quot;": '"',
            "&#39;": "'",
          }[entity] ?? entity)
    )
    .trim();
}

@Injectable()
export class ResendSupportEmailProvider implements SupportEmailProvider {
  constructor(
    private readonly env: EnvService,
    private readonly attachments: ResendAttachmentAdapter
  ) {}

  async retrieve(emailId: string) {
    const key = this.env.RESEND_API_KEY;
    if (!key || !z.string().uuid().safeParse(emailId).success) {
      throw new Error("Support email retrieval unavailable");
    }
    const url = new URL(`https://api.resend.com/emails/receiving/${emailId}?html_format=cid`);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Support email retrieval failed");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const entry = await reader.read();
        if (entry.done) {
          break;
        }
        length += entry.value.length;
        if (length > maxResponseBytes) {
          await reader.cancel();
          throw new Error("Support email exceeds retrieval limit");
        }
        chunks.push(entry.value);
      }
    } finally {
      reader.releaseLock();
    }
    return normalizeSupportEmail(
      JSON.parse(Buffer.concat(chunks, length).toString("utf8")),
      emailId
    );
  }

  download(emailId: string, attachmentId: string) {
    return this.attachments.download(emailId, attachmentId);
  }
}

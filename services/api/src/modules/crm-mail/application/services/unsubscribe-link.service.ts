import { Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { EnvService } from "@corely/config";

const TokenPayloadSchema = z.object({
  v: z.literal(1),
  t: z.string().min(1),
  w: z.string().min(1),
  e: z.string().email(),
  r: z.string().min(1).optional(),
});
export type UnsubscribeTarget = {
  tenantId: string;
  workspaceId: string;
  email: string;
  /** Batch recipient the link was sent to, for per-batch counts. */
  recipientId?: string;
};

/**
 * Opaque unsubscribe links. The address is encrypted (AES-256-GCM) so it never appears in the
 * URL, and the token cannot be forged or altered without the server secret.
 */
@Injectable()
export class UnsubscribeLinkService {
  constructor(private readonly env: EnvService) {}

  private key() {
    const secret = this.env.CRM_MAIL_UNSUBSCRIBE_SECRET;
    return secret ? createHash("sha256").update(`crm-mail-unsubscribe:${secret}`).digest() : null;
  }

  private base() {
    return this.env.API_BASE_URL?.replace(/\/+$/, "") || null;
  }

  /** Whether links can be issued; batch email requires it. */
  configured() {
    return Boolean(this.key() && this.base());
  }

  url(target: UnsubscribeTarget): string | null {
    const key = this.key(),
      base = this.base();
    if (!key || !base) {
      return null;
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const payload = JSON.stringify({
      v: 1,
      t: target.tenantId,
      w: target.workspaceId,
      e: target.email.trim().toLowerCase(),
      ...(target.recipientId ? { r: target.recipientId } : {}),
    });
    const body = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
    const token = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    return `${base}/crm-mail/unsubscribe?token=${token}`;
  }

  /** List-Unsubscribe headers for one recipient (RFC 2369 and RFC 8058 one-click). */
  headers(target: UnsubscribeTarget): Record<string, string> | undefined {
    const url = this.url(target);
    return url
      ? { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
      : undefined;
  }

  read(token: string): UnsubscribeTarget | null {
    const key = this.key();
    if (!key || !/^[A-Za-z0-9_-]{40,2048}$/.test(token)) {
      return null;
    }
    try {
      const raw = Buffer.from(token, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
        "utf8"
      );
      const payload = TokenPayloadSchema.parse(JSON.parse(text));
      return {
        tenantId: payload.t,
        workspaceId: payload.w,
        email: payload.e,
        ...(payload.r ? { recipientId: payload.r } : {}),
      };
    } catch {
      return null;
    }
  }
}

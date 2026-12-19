import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { EnvService } from "@corely/config";
import { MailOAuthProviderSchema, type MailOAuthProvider } from "@corely/contracts";
import {
  MailOAuthStateError,
  type MailOAuthStatePayload,
  type MailOAuthStatePort,
  type MailOAuthTicket,
} from "../../application/ports/mail-oauth.port";

/** How long a user has to finish the provider's consent screen. */
export const MAIL_OAUTH_STATE_TTL_MS = 10 * 60_000;
/** How long the browser has to hand the callback's ticket to the complete route. */
export const MAIL_OAUTH_TICKET_TTL_MS = 5 * 60_000;

const VERSION = 2;
const STATE_AAD = Buffer.from("corely.integrations.mail-oauth-state.v2");
const TICKET_AAD = Buffer.from("corely.integrations.mail-oauth-ticket.v1");

const StateSchema = z
  .object({
    v: z.literal(VERSION),
    k: MailOAuthProviderSchema,
    t: z.string().min(1),
    w: z.string().min(1),
    u: z.string().min(1),
    c: z.string().min(1).nullable(),
    b: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    pv: z.string().min(43).max(128),
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
  })
  .strict();

const TicketSchema = z
  .object({
    k: MailOAuthProviderSchema,
    s: z.string().min(1).max(2048),
    c: z.string().min(1).max(4096),
    exp: z.number().int().positive(),
  })
  .strict();

/**
 * OAuth `state` and callback tickets sealed with AES-256-GCM. The state lets the callback trust
 * tenant, workspace, user, provider and browser binding, and keeps the PKCE verifier confidential
 * even though it travels through the browser. The ticket carries the authorization code back to
 * the Backoffice unreadable. The key is derived from INTEGRATIONS_SECRET_KEY (or JWT_SECRET) under
 * its own label, so it never equals the key that encrypts stored credentials.
 */
@Injectable()
export class MailOAuthStateCodec implements MailOAuthStatePort {
  constructor(private readonly env: EnvService) {}

  issue(
    input: Omit<MailOAuthStatePayload, "codeVerifier" | "issuedAt" | "expiresAt">,
    now: Date
  ): { state: string; codeChallenge: string } {
    const codeVerifier = randomBytes(48).toString("base64url");
    const payload: z.infer<typeof StateSchema> = {
      v: VERSION,
      k: input.kind,
      t: input.tenantId,
      w: input.workspaceId,
      u: input.userId,
      c: input.connectionId,
      b: input.browserBinding,
      pv: codeVerifier,
      iat: now.getTime(),
      exp: now.getTime() + MAIL_OAUTH_STATE_TTL_MS,
    };
    return {
      state: this.seal(payload, STATE_AAD),
      codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    };
  }

  open(state: string, kind: MailOAuthProvider, now: Date): MailOAuthStatePayload {
    const payload = StateSchema.safeParse(this.unseal(state, STATE_AAD, 2048));
    if (!payload.success || payload.data.k !== kind) {
      throw new MailOAuthStateError("invalid");
    }
    if (payload.data.exp <= now.getTime()) {
      throw new MailOAuthStateError("expired");
    }
    return {
      kind: payload.data.k,
      tenantId: payload.data.t,
      workspaceId: payload.data.w,
      userId: payload.data.u,
      connectionId: payload.data.c,
      browserBinding: payload.data.b,
      codeVerifier: payload.data.pv,
      issuedAt: payload.data.iat,
      expiresAt: payload.data.exp,
    };
  }

  sealTicket(ticket: MailOAuthTicket, kind: MailOAuthProvider, now: Date): string {
    const payload: z.infer<typeof TicketSchema> = {
      k: kind,
      s: ticket.state,
      c: ticket.code,
      exp: now.getTime() + MAIL_OAUTH_TICKET_TTL_MS,
    };
    return this.seal(payload, TICKET_AAD);
  }

  openTicket(ticket: string, kind: MailOAuthProvider, now: Date): MailOAuthTicket {
    const payload = TicketSchema.safeParse(this.unseal(ticket, TICKET_AAD, 8192));
    if (!payload.success || payload.data.k !== kind) {
      throw new MailOAuthStateError("invalid");
    }
    if (payload.data.exp <= now.getTime()) {
      throw new MailOAuthStateError("expired");
    }
    return { state: payload.data.s, code: payload.data.c };
  }

  private seal(payload: object, aad: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
  }

  private unseal(value: string, aad: Buffer, maxLength: number): unknown {
    if (!value || value.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new MailOAuthStateError("invalid");
    }
    const raw = Buffer.from(value, "base64url");
    // Only the exact encoding is accepted (a decoder silently drops stray trailing characters).
    if (raw.length < 12 + 16 + 1 || raw.toString("base64url") !== value) {
      throw new MailOAuthStateError("invalid");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key(), raw.subarray(0, 12));
      decipher.setAAD(aad);
      decipher.setAuthTag(raw.subarray(12, 28));
      const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
        "utf8"
      );
      return JSON.parse(json) as unknown;
    } catch {
      throw new MailOAuthStateError("invalid");
    }
  }

  private key(): Buffer {
    const material = this.env.INTEGRATIONS_SECRET_KEY ?? this.env.JWT_SECRET;
    if (!material) {
      throw new Error("INTEGRATIONS_SECRET_KEY or JWT_SECRET must be configured");
    }
    return createHash("sha256").update("corely.mail-oauth-state\u0000").update(material).digest();
  }
}

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { EnvService } from "@corely/config";
import { MailOAuthProviderSchema, type MailOAuthProvider } from "@corely/contracts";
import {
  MailOAuthStateError,
  type MailOAuthStatePayload,
  type MailOAuthStatePort,
} from "../../application/ports/mail-oauth.port";

/** How long a user has to finish the provider's consent screen. */
export const MAIL_OAUTH_STATE_TTL_MS = 10 * 60_000;

const VERSION = 1;
const AAD = Buffer.from("corely.integrations.mail-oauth-state.v1");

const PayloadSchema = z
  .object({
    v: z.literal(VERSION),
    k: MailOAuthProviderSchema,
    t: z.string().min(1),
    w: z.string().min(1),
    u: z.string().min(1),
    c: z.string().min(1).nullable(),
    pv: z.string().min(43).max(128),
    exp: z.number().int().positive(),
  })
  .strict();

/**
 * OAuth `state` sealed with AES-256-GCM: the callback can trust tenant, workspace, user and
 * provider without a session, and the PKCE verifier stays confidential even though the state
 * travels through the browser. The key is derived from INTEGRATIONS_SECRET_KEY (or JWT_SECRET)
 * under its own label, so it never equals the key that encrypts stored credentials.
 */
@Injectable()
export class MailOAuthStateCodec implements MailOAuthStatePort {
  constructor(private readonly env: EnvService) {}

  issue(
    input: Omit<MailOAuthStatePayload, "codeVerifier" | "expiresAt">,
    now: Date
  ): { state: string; codeChallenge: string } {
    const codeVerifier = randomBytes(48).toString("base64url");
    const payload: z.infer<typeof PayloadSchema> = {
      v: VERSION,
      k: input.kind,
      t: input.tenantId,
      w: input.workspaceId,
      u: input.userId,
      c: input.connectionId,
      pv: codeVerifier,
      exp: now.getTime() + MAIL_OAUTH_STATE_TTL_MS,
    };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    return {
      state: Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url"),
      codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    };
  }

  open(state: string, kind: MailOAuthProvider, now: Date): MailOAuthStatePayload {
    const payload = this.decrypt(state);
    if (payload.k !== kind) {
      throw new MailOAuthStateError("invalid");
    }
    if (payload.exp <= now.getTime()) {
      throw new MailOAuthStateError("expired");
    }
    return {
      kind: payload.k,
      tenantId: payload.t,
      workspaceId: payload.w,
      userId: payload.u,
      connectionId: payload.c,
      codeVerifier: payload.pv,
      expiresAt: payload.exp,
    };
  }

  private decrypt(state: string) {
    if (!state || state.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(state)) {
      throw new MailOAuthStateError("invalid");
    }
    const raw = Buffer.from(state, "base64url");
    if (raw.length < 12 + 16 + 1) {
      throw new MailOAuthStateError("invalid");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key(), raw.subarray(0, 12));
      decipher.setAAD(AAD);
      decipher.setAuthTag(raw.subarray(12, 28));
      const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
        "utf8"
      );
      return PayloadSchema.parse(JSON.parse(json));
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

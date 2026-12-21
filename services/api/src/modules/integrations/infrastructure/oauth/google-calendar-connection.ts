import { createHash, randomBytes } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { z } from "zod";
import { IntegrationSecretsService } from "../secrets/integration-secrets.service";

const calendarScope = "https://www.googleapis.com/auth/calendar.events.owned";
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");

export type GoogleCalendarAccountScope = { tenantId: string; workspaceId: string; userId: string };

const accountSchema = z.object({ sub: z.string().min(1), email: z.string().email() });
const credentialSchema = accountSchema.extend({ refreshToken: z.string().min(1) });
const stateSchema = z.object({
  purpose: z.literal("google-calendar-consent"),
  tenantId: z.string().min(1),
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
  returnPath: z.string().startsWith("/"),
  browserBinding: z.string(),
  codeVerifier: z.string(),
  expiresAt: z.number(),
});
const ticketSchema = z.object({
  purpose: z.literal("google-calendar-completion"),
  state: stateSchema,
  code: z.string().min(1).max(2048),
});
const grantSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

/** Host credentials stay in Integrations, independently of whatever kind of appointment uses them. */
@Injectable()
export class GoogleCalendarConnection {
  constructor(
    private readonly env: EnvService,
    private readonly secrets: IntegrationSecretsService,
    @Inject(EXT_KV_PORT) private readonly store: ExtKvPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  isConfigured() {
    return Boolean(this.config());
  }

  async account(scope: GoogleCalendarAccountScope, accountId?: string) {
    const stored = await this.credential(scope, accountId);
    return stored ? accountSchema.parse(stored) : null;
  }

  start(scope: GoogleCalendarAccountScope, returnPath: string) {
    const config = this.requireConfig();
    const browserProof = nonce();
    const codeVerifier = nonce();
    const state = this.secrets.encrypt(
      JSON.stringify(
        stateSchema.parse({
          ...scope,
          purpose: "google-calendar-consent",
          returnPath,
          browserBinding: digest(browserProof),
          codeVerifier,
          expiresAt: this.clock.now().getTime() + 10 * 60_000,
        })
      )
    );
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: `openid email ${calendarScope}`,
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge_method: "S256",
      code_challenge: digest(codeVerifier),
    }).toString();
    return { url: url.toString(), browserProof };
  }

  callback(state: string | undefined, code: string | undefined) {
    const payload = stateSchema.parse(this.unseal(state, 4096));
    const config = this.requireConfig();
    const web = new URL(config.webBase);
    const destination = new URL(payload.returnPath, web);
    if (destination.origin !== web.origin) {
      throw new BadRequestException("Invalid return path");
    }
    const ticket =
      code && code.length <= 2048 && payload.expiresAt > this.clock.now().getTime()
        ? this.secrets.encrypt(
            JSON.stringify({ purpose: "google-calendar-completion", state: payload, code })
          )
        : null;
    return { destination, ticket };
  }

  async complete(
    scope: GoogleCalendarAccountScope,
    returnPath: string,
    ticket: string,
    browserProof: string,
    expectedAccountId?: string
  ) {
    const parsed = ticketSchema.safeParse(this.unseal(ticket, 8192));
    if (!parsed.success) {
      throw new ForbiddenException("Google connection expired. Start again.");
    }
    const { state, code } = parsed.data;
    if (
      state.tenantId !== scope.tenantId ||
      state.workspaceId !== scope.workspaceId ||
      state.userId !== scope.userId ||
      state.returnPath !== returnPath ||
      state.browserBinding !== digest(browserProof) ||
      state.expiresAt <= this.clock.now().getTime()
    ) {
      throw new ForbiddenException("Google connection expired. Start again.");
    }
    const config = this.requireConfig();
    const grant = await this.grant({
      grant_type: "authorization_code",
      code,
      code_verifier: state.codeVerifier,
      redirect_uri: config.redirectUri,
    });
    if (!grant.refresh_token || !grant.scope?.split(/\s+/).includes(calendarScope)) {
      throw new ConflictException("Allow Google Calendar access to create meetings.");
    }
    const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${grant.access_token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      throw new ServiceUnavailableException("Google account could not be verified.");
    }
    const account = accountSchema
      .extend({ email_verified: z.literal(true) })
      .parse(await response.json());
    if (expectedAccountId && account.sub !== expectedAccountId) {
      throw new ConflictException("Reconnect the Google account that owns this meeting.");
    }
    const credential = credentialSchema.parse({ ...account, refreshToken: grant.refresh_token });
    await this.uow.withinTransaction(async (tx) => {
      const owner = await this.store.get(this.key(scope), tx);
      if (typeof owner?.value === "string") {
        const previous = credentialSchema.safeParse(this.unseal(owner.value, 8192));
        if (
          previous.success &&
          previous.data.sub !== account.sub &&
          !(await this.store.get(this.key(scope, previous.data.sub), tx))
        ) {
          await this.store.set({ ...this.key(scope, previous.data.sub), value: owner.value }, tx);
        }
      }
      const value = this.secrets.encrypt(JSON.stringify(credential));
      await this.store.set({ ...this.key(scope, account.sub), value }, tx);
      await this.store.set({ ...this.key(scope), value }, tx);
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "integration.google_calendar.connected",
          entityType: "IntegrationConnection",
          entityId: scope.userId,
          metadata: { workspaceId: scope.workspaceId },
        },
        tx
      );
    });
  }

  async accessToken(scope: GoogleCalendarAccountScope, accountId: string) {
    const credential = await this.credential(scope, accountId);
    if (!credential) {
      throw new ConflictException("Connect the Google account that owns this meeting.");
    }
    const grant = await this.grant({
      grant_type: "refresh_token",
      refresh_token: credential.refreshToken,
    });
    return grant.access_token;
  }

  private config() {
    const clientId = this.env.GOOGLE_CALENDAR_OAUTH_CLIENT_ID;
    const clientSecret = this.env.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET;
    const redirectUri =
      this.env.GOOGLE_CALENDAR_OAUTH_REDIRECT_URI ??
      (this.env.API_BASE_URL
        ? `${this.env.API_BASE_URL.replace(/\/+$/, "")}/integrations/google-calendar/callback`
        : undefined);
    const webBase = this.env.WEB_BASE_URL;
    return clientId &&
      clientSecret &&
      redirectUri &&
      webBase &&
      (this.env.INTEGRATIONS_SECRET_KEY || this.env.JWT_SECRET)
      ? { clientId, clientSecret, redirectUri, webBase }
      : null;
  }

  private requireConfig() {
    const config = this.config();
    if (!config) {
      throw new ServiceUnavailableException("Google Meet is unavailable. You can paste a link.");
    }
    return config;
  }

  private async grant(params: Record<string, string>) {
    const { clientId, clientSecret } = this.requireConfig();
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ ...params, client_id: clientId, client_secret: clientSecret }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        throw new ConflictException("Reconnect Google to continue, or paste a meeting link.");
      }
      throw new ServiceUnavailableException("Google is unavailable. Try again or paste a link.");
    }
    return grantSchema.parse(await response.json());
  }

  private unseal(value: string | undefined, max: number): unknown {
    if (!value || value.length > max) {
      return null;
    }
    try {
      return JSON.parse(this.secrets.decrypt(value));
    } catch {
      return null;
    }
  }

  private async credential(scope: GoogleCalendarAccountScope, accountId?: string) {
    const stored = accountId
      ? ((await this.store.get(this.key(scope, accountId))) ??
        (await this.store.get(this.key(scope))))
      : await this.store.get(this.key(scope));
    const credential =
      typeof stored?.value === "string"
        ? credentialSchema.parse(this.unseal(stored.value, 8192))
        : null;
    return !accountId || credential?.sub === accountId ? credential : null;
  }

  private key({ tenantId, workspaceId, userId }: GoogleCalendarAccountScope, accountId?: string) {
    return {
      tenantId,
      moduleId: "integrations",
      scope: `workspace:${workspaceId}:google-calendar${accountId ? ":accounts" : ""}`,
      key: accountId ? JSON.stringify([userId, accountId]) : userId,
    };
  }
}

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import { z } from "zod";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../../shared/ports/idempotency-storage.port";
import { WorkspaceIntegrationConnections } from "../../application/services/workspace-integration-connections.service";
import { IntegrationSecretsService } from "../secrets/integration-secrets.service";
import { DriveFailure } from "../providers/google-drive-client";

const kind = "google_drive";
const driveScope = "https://www.googleapis.com/auth/drive.file";
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");
export type DriveWorkspace = { tenantId: string; workspaceId: string };
export type DriveActor = DriveWorkspace & { userId: string };

const scopeSchema = z.object({
  tenantId: z.string().min(1),
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
});
const stateSchema = scopeSchema.extend({
  purpose: z.literal("drive-filing-consent"),
  browserBinding: z.string(),
  verifier: z.string(),
  expiresAt: z.number(),
});
const ticketSchema = z.object({
  purpose: z.literal("drive-filing-complete"),
  state: stateSchema,
  code: z.string().min(1).max(2048),
});
const grantSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});
const identitySchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.literal(true),
});
const accountSchema = z.object({
  subject: z.string().min(1),
  identity: z.string().uuid(),
});

@Injectable()
export class GoogleDriveConnection {
  constructor(
    private readonly env: EnvService,
    private readonly secrets: IntegrationSecretsService,
    private readonly connections: WorkspaceIntegrationConnections,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort
  ) {}

  async state(scope: DriveWorkspace) {
    const current = await this.connections.latest(scope.tenantId, scope.workspaceId, kind);
    const connection =
      current?.status === "active" && current.hasSecret
        ? "connected"
        : current?.status === "invalid"
          ? "reconnect"
          : "disconnected";
    return {
      available: Boolean(this.config()),
      pickerAvailable: Boolean(this.pickerConfig()),
      connection: connection as "connected" | "reconnect" | "disconnected",
      account: current?.displayName ?? null,
    };
  }

  start(actor: DriveActor) {
    const config = this.requireConfig();
    const browserProof = nonce();
    const verifier = nonce();
    const state = this.secrets.encrypt(
      JSON.stringify(
        stateSchema.parse({
          ...actor,
          purpose: "drive-filing-consent",
          browserBinding: digest(browserProof),
          verifier,
          expiresAt: Date.now() + 10 * 60_000,
        })
      )
    );
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: `openid email ${driveScope}`,
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge_method: "S256",
      code_challenge: digest(verifier),
    }).toString();
    return { consentUrl: url.toString(), browserProof };
  }

  callback(rawState: string, code: string | undefined) {
    const state = stateSchema.parse(this.unseal(rawState, 4096));
    const destination = new URL("/settings/workspace", this.requireConfig().webBase);
    const ticket =
      code && code.length <= 2048 && state.expiresAt > Date.now()
        ? this.secrets.encrypt(JSON.stringify({ purpose: "drive-filing-complete", state, code }))
        : undefined;
    destination.hash = new URLSearchParams(
      ticket ? { driveTicket: ticket } : { driveResult: "cancelled" }
    ).toString();
    return destination;
  }

  async complete(actor: DriveActor, ticket: string, browserProof: string) {
    const parsed = ticketSchema.safeParse(this.unseal(ticket, 8192));
    if (!parsed.success) {
      throw new ForbiddenException("Drive consent expired. Start again.");
    }
    const { state, code } = parsed.data;
    if (
      state.tenantId !== actor.tenantId ||
      state.workspaceId !== actor.workspaceId ||
      state.userId !== actor.userId ||
      state.browserBinding !== digest(browserProof) ||
      state.expiresAt <= Date.now()
    ) {
      throw new ForbiddenException("Drive consent expired. Start again.");
    }
    const { redirectUri } = this.requireConfig();
    const grant = await this.grant({
      grant_type: "authorization_code",
      code,
      code_verifier: state.verifier,
      redirect_uri: redirectUri,
    });
    if (!grant.refresh_token || !grant.scope?.split(/\s+/).includes(driveScope)) {
      throw new ConflictException("Allow access to selected Google Drive files to continue.");
    }
    const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${grant.access_token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      throw new ServiceUnavailableException("The Google account could not be verified.");
    }
    const account = identitySchema.parse(await response.json());
    const refreshToken = grant.refresh_token;
    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.idempotency.lock?.(
        "integrations.drive-account",
        actor.tenantId,
        actor.workspaceId,
        tx
      );
      const old = await this.connections.latest(actor.tenantId, actor.workspaceId, kind, tx);
      const previous = accountSchema.safeParse(old?.config);
      const identity =
        previous.success && previous.data.subject === account.sub
          ? previous.data.identity
          : randomUUID();
      const saved = await this.connections.save(
        actor.tenantId,
        actor.workspaceId,
        kind,
        {
          authMethod: "oauth2",
          displayName: account.email,
          config: { subject: account.sub, identity },
          secret: refreshToken,
        },
        tx
      );
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "integration.google_drive.connected",
          entityType: "IntegrationConnection",
          entityId: saved.id,
          metadata: { workspaceId: actor.workspaceId },
        },
        tx
      );
    });
  }

  async disconnect(actor: DriveActor) {
    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.idempotency.lock?.(
        "integrations.drive-account",
        actor.tenantId,
        actor.workspaceId,
        tx
      );
      const current = await this.connections.latest(actor.tenantId, actor.workspaceId, kind, tx);
      if (!current || current.status === "disabled") {
        return;
      }
      await this.connections.setStatus(
        actor.tenantId,
        actor.workspaceId,
        current.id,
        "disabled",
        tx
      );
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "integration.google_drive.disconnected",
          entityType: "IntegrationConnection",
          entityId: current.id,
          metadata: { workspaceId: actor.workspaceId },
        },
        tx
      );
    });
  }

  async isConnected(scope: DriveWorkspace, identity: string) {
    const current = await this.connections.latest(scope.tenantId, scope.workspaceId, kind);
    const account = accountSchema.safeParse(current?.config);
    return (
      current?.status === "active" &&
      current.hasSecret &&
      account.success &&
      account.data.identity === identity
    );
  }

  async grantFor(scope: DriveWorkspace, identity?: string) {
    const current = await this.connections.latestWithSecret(
      scope.tenantId,
      scope.workspaceId,
      kind
    );
    const account = accountSchema.safeParse(current?.descriptor.config);
    if (
      current?.descriptor.status !== "active" ||
      !current.secret ||
      !account.success ||
      (identity && identity !== account.data.identity)
    ) {
      throw new DriveFailure("reconnect");
    }
    try {
      const grant = await this.grant({
        grant_type: "refresh_token",
        refresh_token: current.secret,
      });
      if (grant.scope && !grant.scope.split(/\s+/).includes(driveScope)) {
        throw new DriveFailure("reconnect");
      }
      return { token: grant.access_token, identity: account.data.identity };
    } catch (error) {
      if (error instanceof DriveFailure && error.code === "reconnect") {
        const { id, updatedAt } = current.descriptor;
        await this.unitOfWork.withinTransaction(async (tx) => {
          await this.idempotency.lock?.(
            "integrations.drive-account",
            scope.tenantId,
            scope.workspaceId,
            tx
          );
          const latest = await this.connections.latest(scope.tenantId, scope.workspaceId, kind, tx);
          if (latest?.id === id && latest.status === "active" && latest.updatedAt === updatedAt) {
            await this.connections.setStatus(scope.tenantId, scope.workspaceId, id, "invalid", tx);
          }
        });
      }
      throw error;
    }
  }

  async picker(scope: DriveWorkspace) {
    const config = this.pickerConfig();
    if (!config) {
      throw new ServiceUnavailableException("Google Picker is unavailable.");
    }
    return { ...config, accessToken: (await this.grantFor(scope)).token };
  }

  private pickerConfig() {
    const apiKey = this.env.getValue("GOOGLE_DRIVE_PICKER_API_KEY");
    const appId = this.env.getValue("GOOGLE_DRIVE_PICKER_APP_ID");
    return apiKey && appId ? { apiKey, appId } : undefined;
  }

  private config() {
    const clientId = this.env.getValue("GOOGLE_DRIVE_OAUTH_CLIENT_ID");
    const clientSecret = this.env.getValue("GOOGLE_DRIVE_OAUTH_CLIENT_SECRET");
    const redirectUri =
      this.env.getValue("GOOGLE_DRIVE_OAUTH_REDIRECT_URI") ??
      (this.env.API_BASE_URL
        ? `${this.env.API_BASE_URL.replace(/\/+$/, "")}/integrations/google-drive/callback`
        : undefined);
    const webBase = this.env.WEB_BASE_URL;
    return clientId &&
      clientSecret &&
      redirectUri &&
      webBase &&
      (this.env.INTEGRATIONS_SECRET_KEY || this.env.JWT_SECRET)
      ? { clientId, clientSecret, redirectUri, webBase }
      : undefined;
  }

  private requireConfig() {
    const config = this.config();
    if (!config) {
      throw new ServiceUnavailableException("Google Drive is unavailable.");
    }
    return config;
  }

  private async grant(fields: Record<string, string>) {
    const { clientId, clientSecret } = this.requireConfig();
    let response: Response;
    try {
      response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({ ...fields, client_id: clientId, client_secret: clientSecret }),
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      throw new DriveFailure("provider-unavailable");
    }
    if (!response.ok) {
      throw new DriveFailure(
        response.status === 400 || response.status === 401 ? "reconnect" : "provider-unavailable"
      );
    }
    return grantSchema.parse(await response.json());
  }

  private unseal(value: string, maxLength: number): unknown {
    if (!value || value.length > maxLength) {
      throw new BadRequestException("Drive consent expired. Start again.");
    }
    try {
      return JSON.parse(this.secrets.decrypt(value));
    } catch {
      throw new BadRequestException("Drive consent expired. Start again.");
    }
  }
}

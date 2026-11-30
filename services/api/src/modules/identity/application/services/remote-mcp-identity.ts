import { randomUUID } from "node:crypto";
import {
  remoteMcpSettingsPath,
  remoteMcpTasksScope,
  type RemoteMcpConnectionsSchema,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { AUDIT_PORT_TOKEN, type AuditPort } from "../ports/audit.port";
import { CLI_GRANT_LOCK, type CliGrantLock } from "../ports/cli-grant-lock.port";
import type { SsoCryptoPort } from "../ports/sso-crypto.port";
import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../ports/user-repository.port";
import { GetWorkspacePermissionsUseCase } from "../use-cases/get-workspace-permissions.usecase";
import {
  REMOTE_MCP_CRYPTO,
  REMOTE_MCP_RESOURCE_METADATA,
  RemoteMcpRegistration,
} from "./remote-mcp-registration";
import { SsoSessionService } from "./sso-session.service";

const grantModuleId = "identity-remote-mcp";
const consentLifetime = 5 * 60_000;
const codeLifetime = 60_000;
const accessLifetimeSeconds = 3600;
const sealed = z.string().regex(/^[A-Za-z0-9_-]{64,3072}$/);
const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(128);
const callback = z.object({ client_id: id, redirect_uri: z.string().max(512) });
const authorization = callback.extend({
  response_type: z.literal("code"),
  scope: z.literal(remoteMcpTasksScope),
  resource: z.string().max(260),
  code_challenge: challenge,
  code_challenge_method: z.literal("S256"),
  state: z.string().min(1).max(512).optional(),
});
const tokenRequest = callback.extend({
  grant_type: z.literal("authorization_code"),
  code: z.string().max(3072),
  code_verifier: verifier,
  resource: z.string().max(260),
});

const actorSchema = z.object({ userId: id, tenantId: id, workspaceId: id });
const pendingSchema = authorization.extend({ grantId: z.string().uuid(), expiresAt: z.number() });
const locatorSchema = actorSchema
  .pick({ userId: true, tenantId: true })
  .extend({ grantId: z.string().uuid() });
const credentialSchema = locatorSchema.extend({ secret: challenge });
const grantSchema = actorSchema.extend({
  grantId: z.string().uuid(),
  clientId: id,
  redirectUri: z.string(),
  scope: z.literal(remoteMcpTasksScope),
  issuer: z.string(),
  resource: z.string(),
  expiresAt: z.number(),
  proof: hash,
  status: z.enum(["denied", "code", "active", "revoked"]),
  codeChallenge: challenge.nullable(),
});

type BrowserActor = Required<z.infer<typeof actorSchema>>;
type GrantLocator = z.infer<typeof locatorSchema>;
type Grant = z.infer<typeof grantSchema>;
type Pending = z.infer<typeof pendingSchema>;
type OAuthError =
  | "invalid_client"
  | "invalid_request"
  | "invalid_grant"
  | "invalid_target"
  | "invalid_scope"
  | "access_denied"
  | "unsupported_response_type"
  | "unsupported_grant_type";

export type RemoteMcpPrincipal = BrowserActor & { grantId: string; roleIds: string[] };

@Injectable()
export class RemoteMcpIdentity {
  constructor(
    private readonly registrations: RemoteMcpRegistration,
    @Inject(forwardRef(() => SsoSessionService)) private readonly sessions: SsoSessionService,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort,
    @Inject(REMOTE_MCP_CRYPTO) private readonly crypto: SsoCryptoPort,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(CLI_GRANT_LOCK) private readonly lock: CliGrantLock,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT_TOKEN) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  enabled() {
    return this.registrations.enabled;
  }

  resource() {
    return this.registrations.resource;
  }

  challenge() {
    return `Bearer resource_metadata="${this.registrations.apiOrigin}${REMOTE_MCP_RESOURCE_METADATA}", scope="${remoteMcpTasksScope}"`;
  }

  startAuthorization(query: unknown) {
    this.registrations.assertEnabled();
    const target = callback.safeParse(query);
    if (
      !target.success ||
      !this.registrations.client(target.data.client_id, target.data.redirect_uri)
    ) {
      throw oauthError("invalid_client");
    }
    const parsed = authorization.safeParse(query);
    if (!parsed.success) {
      const state = z.object({ state: authorization.shape.state }).safeParse(query);
      const error: OAuthError = parsed.error.issues.some((issue) => issue.path[0] === "scope")
        ? "invalid_scope"
        : parsed.error.issues.some((issue) => issue.path[0] === "response_type")
          ? "unsupported_response_type"
          : "invalid_request";
      return this.callback(target.data.redirect_uri, {
        error,
        ...(state.success ? state.data : {}),
      });
    }
    if (parsed.data.resource !== this.registrations.resource) {
      return this.callback(parsed.data.redirect_uri, {
        error: "invalid_target",
        state: parsed.data.state,
      });
    }
    const pending: Pending = {
      ...parsed.data,
      grantId: randomUUID(),
      expiresAt: this.now() + consentLifetime,
    };
    const request = this.seal("request", pending);
    if (!sealed.safeParse(request).success) {
      return this.callback(pending.redirect_uri, {
        error: "invalid_request",
        state: pending.state,
      });
    }
    const url = new URL(remoteMcpSettingsPath, this.registrations.backofficeOrigin);
    url.hash = new URLSearchParams({ request }).toString();
    return url.href;
  }

  async prepareConsent(actor: BrowserActor, request: string) {
    this.registrations.assertEnabled();
    const pending = this.unseal("request", request, pendingSchema);
    const client = this.requirePendingClient(pending);
    await this.currentPrincipal(actor);
    const workspace = await this.workspaces.execute(actor);
    return {
      approval: this.seal("approval", pending, actor),
      clientName: client.name,
      workspaceName: workspace.name,
      expiresInMinutes: accessLifetimeSeconds / 60,
      canApprove: await this.canReadTasks(actor),
    };
  }

  async decide(actor: BrowserActor, approval: string, decision: "allow" | "deny") {
    this.registrations.assertEnabled();
    const pending = this.unseal("approval", approval, pendingSchema, actor);
    if (!pending) {
      throw new ForbiddenException(
        "Connection approval belongs to a different workspace or account"
      );
    }
    const locator = { tenantId: actor.tenantId, userId: actor.userId, grantId: pending.grantId };
    return this.withGrantLock(locator, async (tx) => {
      this.requirePendingClient(pending);
      await this.currentPrincipal(actor);
      if (decision === "allow" && !(await this.canReadTasks(actor))) {
        throw new ForbiddenException("Task lookup permission is required");
      }
      const key = this.key(locator);
      if (await this.storage.get(key, tx)) {
        throw new ConflictException("This client request already has a decision");
      }
      const allowed = decision === "allow";
      const secret = this.crypto.secret();
      const value: Grant = {
        ...actor,
        grantId: pending.grantId,
        clientId: pending.client_id,
        redirectUri: pending.redirect_uri,
        resource: pending.resource,
        issuer: this.registrations.issuer,
        scope: pending.scope,
        expiresAt: this.now() + codeLifetime,
        proof: this.crypto.hash(secret),
        status: allowed ? "code" : "denied",
        codeChallenge: allowed ? pending.code_challenge : null,
      };
      await this.storage.set({ ...key, value }, tx);
      const response: Record<string, string | undefined> = { state: pending.state };
      if (allowed) {
        response.code = `corely-mcp-code.${this.seal("code", { ...locator, secret })}`;
      } else {
        response.error = "access_denied";
      }
      return { redirectTo: this.callback(pending.redirect_uri, response) };
    });
  }

  async exchange(body: unknown) {
    this.registrations.assertEnabled();
    const grantType = z.object({ grant_type: z.string() }).safeParse(body);
    if (grantType.success && grantType.data.grant_type !== "authorization_code") {
      throw oauthError("unsupported_grant_type");
    }
    const parsed = tokenRequest.safeParse(body);
    if (!parsed.success) {
      throw oauthError("invalid_request");
    }
    const request = parsed.data;
    if (!this.registrations.client(request.client_id, request.redirect_uri)) {
      throw oauthError("invalid_client");
    }
    if (request.resource !== this.registrations.resource) {
      throw oauthError("invalid_target");
    }
    const encryptedCode = /^corely-mcp-code\.([A-Za-z0-9_-]+)$/.exec(request.code)?.[1];
    const code = this.unseal("code", encryptedCode, credentialSchema);
    if (!code) {
      throw oauthError("invalid_grant");
    }
    return this.withGrantLock(code, async (tx) => {
      const grant = await this.grant(code, "code", tx);
      if (
        !grant ||
        grant.clientId !== request.client_id ||
        grant.redirectUri !== request.redirect_uri ||
        !grant.codeChallenge ||
        !this.crypto.equal(grant.codeChallenge, this.crypto.challenge(request.code_verifier))
      ) {
        throw oauthError("invalid_grant");
      }
      try {
        await this.currentPrincipal(grant);
        if (!(await this.canReadTasks(grant))) {
          throw new ForbiddenException();
        }
      } catch (error) {
        if (error instanceof UnauthorizedException || error instanceof ForbiddenException) {
          throw oauthError("invalid_grant");
        }
        throw error;
      }
      const now = this.now();
      if (grant.expiresAt <= now) {
        throw oauthError("invalid_grant");
      }
      const secret = this.crypto.secret();
      const value: Grant = {
        ...grant,
        proof: this.crypto.hash(secret),
        status: "active",
        codeChallenge: null,
        expiresAt: now + accessLifetimeSeconds * 1000,
      };
      await this.storage.set({ ...this.key(code), value }, tx);
      await this.record(value, "issued", tx);
      const locator = locatorSchema.parse(code);
      return {
        access_token: `corely-mcp.${this.seal("access", { ...locator, secret })}`,
        token_type: "Bearer",
        expires_in: accessLifetimeSeconds,
        scope: remoteMcpTasksScope,
      };
    });
  }

  async authenticate(authorizationHeader: string | undefined): Promise<RemoteMcpPrincipal> {
    this.registrations.assertEnabled();
    const encrypted = /^Bearer corely-mcp\.([A-Za-z0-9_-]{64,3072})$/i.exec(
      authorizationHeader ?? ""
    )?.[1];
    const credential = this.unseal("access", encrypted, credentialSchema);
    const grant = credential ? await this.grant(credential, "active") : null;
    if (!grant) {
      throw new UnauthorizedException("MCP access token required");
    }
    try {
      return { ...(await this.currentPrincipal(grant)), grantId: grant.grantId };
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof UnauthorizedException) {
        throw new UnauthorizedException("MCP access token unavailable");
      }
      throw error;
    }
  }

  async connections(actor: BrowserActor): Promise<z.infer<typeof RemoteMcpConnectionsSchema>> {
    if (!this.enabled()) {
      return { enabled: false, connections: [] };
    }
    await this.currentPrincipal(actor);
    const entries = await this.storage.list(this.scopeKey(actor));
    return {
      enabled: true,
      connections: entries.flatMap(({ value }) => {
        const grant = grantSchema.parse(value);
        const clientName = this.registrations.client(grant.clientId, grant.redirectUri)?.name;
        return grant.workspaceId === actor.workspaceId &&
          grant.issuer === this.registrations.issuer &&
          grant.resource === this.registrations.resource &&
          grant.status === "active" &&
          grant.expiresAt > this.now() &&
          clientName
          ? [{ id: grant.grantId, clientName, expiresAt: new Date(grant.expiresAt).toISOString() }]
          : [];
      }),
    };
  }

  async revoke(actor: BrowserActor, grantId: string) {
    this.registrations.assertEnabled();
    const locator = { ...actor, grantId };
    await this.withGrantLock(locator, async (tx) => {
      await this.currentPrincipal(actor);
      const key = this.key(locator);
      const entry = await this.storage.get(key, tx);
      const grant = grantSchema.safeParse(entry?.value);
      if (
        !grant.success ||
        grant.data.tenantId !== actor.tenantId ||
        grant.data.workspaceId !== actor.workspaceId ||
        grant.data.userId !== actor.userId ||
        grant.data.grantId !== grantId ||
        !["active", "revoked"].includes(grant.data.status)
      ) {
        throw new NotFoundException();
      }
      if (grant.data.status === "active") {
        const value: Grant = {
          ...grant.data,
          status: "revoked",
          proof: this.crypto.hash(this.crypto.secret()),
        };
        await this.storage.set({ ...key, value }, tx);
        await this.record(value, "revoked", tx);
      }
    });
  }

  private requirePendingClient(pending: Pending | undefined) {
    const client = pending && this.registrations.client(pending.client_id, pending.redirect_uri);
    if (
      !client ||
      !pending ||
      pending.expiresAt <= this.now() ||
      pending.resource !== this.registrations.resource
    ) {
      throw new BadRequestException("This client request expired or is unavailable");
    }
    return client;
  }

  private async currentPrincipal({ userId, tenantId, workspaceId }: BrowserActor) {
    if (!(await this.users.findById(userId))?.isActive()) {
      throw new UnauthorizedException("Account unavailable");
    }
    const { roleIds } = await this.sessions.principal(userId, tenantId, workspaceId);
    return { userId, tenantId, workspaceId, roleIds };
  }

  private async canReadTasks(actor: BrowserActor) {
    const { permissions } = await this.permissions.execute(actor);
    return (
      !permissions.denied.includes(remoteMcpTasksScope) &&
      (permissions.allowAll || permissions.allowed.includes(remoteMcpTasksScope))
    );
  }

  private async grant(
    locator: z.infer<typeof credentialSchema>,
    status: "code" | "active",
    tx?: TransactionContext
  ) {
    const entry = await this.storage.get(this.key(locator), tx);
    const grant = grantSchema.safeParse(entry?.value).data;
    return grant &&
      grant.grantId === locator.grantId &&
      grant.userId === locator.userId &&
      grant.tenantId === locator.tenantId &&
      grant.issuer === this.registrations.issuer &&
      grant.resource === this.registrations.resource &&
      grant.status === status &&
      grant.expiresAt > this.now() &&
      this.registrations.client(grant.clientId, grant.redirectUri) &&
      this.crypto.equal(grant.proof, this.crypto.hash(locator.secret))
      ? { ...grant, userId: grant.userId, tenantId: grant.tenantId, workspaceId: grant.workspaceId }
      : null;
  }

  private withGrantLock<T>(locator: GrantLocator, run: (tx: TransactionContext) => Promise<T>) {
    return this.uow.withinTransaction(async (tx) => {
      await this.lock.acquire(JSON.stringify(this.key(locator)), tx);
      return run(tx);
    });
  }

  private key({ tenantId, userId, grantId }: GrantLocator) {
    return { ...this.scopeKey({ tenantId, userId }), key: grantId };
  }

  private scopeKey({ tenantId, userId }: Omit<GrantLocator, "grantId">) {
    return {
      tenantId,
      moduleId: grantModuleId,
      scope: JSON.stringify([this.crypto.csrf(grantModuleId, this.binding("grant")), userId]),
    };
  }

  private record(grant: Grant, outcome: "issued" | "revoked", tx: TransactionContext) {
    return this.audit.write(
      {
        tenantId: grant.tenantId,
        actorUserId: grant.userId,
        action: `identity.remote_mcp.${outcome}`,
        targetType: "RemoteMcpGrant",
        targetId: grant.grantId,
        metadataJson: JSON.stringify({ workspaceId: grant.workspaceId, clientId: grant.clientId }),
      },
      tx
    );
  }

  private now() {
    return this.clock.now().getTime();
  }

  private seal(kind: string, data: object, actor?: BrowserActor) {
    return this.crypto.encrypt(JSON.stringify(data), this.binding(kind, actor));
  }

  private unseal<T>(
    kind: string,
    value: string | undefined,
    schema: z.ZodType<T>,
    actor?: BrowserActor
  ): T | undefined {
    if (!value || !sealed.safeParse(value).success) {
      return;
    }
    try {
      return schema.parse(JSON.parse(this.crypto.decrypt(value, this.binding(kind, actor))));
    } catch {
      return;
    }
  }

  private binding(kind: string, actor?: BrowserActor) {
    return JSON.stringify([
      grantModuleId,
      this.registrations.environment,
      this.registrations.issuer,
      this.registrations.resource,
      kind,
      ...(actor ? [actor.tenantId, actor.workspaceId, actor.userId] : []),
    ]);
  }

  private callback(uri: string, params: Record<string, string | undefined>) {
    const url = new URL(uri);
    url.searchParams.set("iss", this.registrations.issuer);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined) {
        url.searchParams.set(name, value);
      }
    }
    return url.href;
  }
}

function oauthError(error: OAuthError) {
  return new BadRequestException({ error });
}

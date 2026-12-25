import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AuditPort, TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import type { IntegrationConnectionStatus, IntegrationKind } from "@corely/contracts";
import type { ClockPort } from "../../../shared/ports/clock.port";
import { IntegrationConnectionEntity } from "../domain/integration-connection.entity";
import {
  mailConnectionReadsInbox,
  missingMailScopes,
  parseStoredMailOAuthTokens,
  serializeMailOAuthTokens,
} from "../domain/mail-oauth-credentials";
import type { IntegrationConnectionRepositoryPort } from "../application/ports/integration-connection-repository.port";
import { MailOAuthStateError } from "../application/ports/mail-oauth.port";
import { IntegrationConnectionResolverService } from "../application/services/integration-connection-resolver.service";
import { IntegrationProviderRegistryService } from "../application/services/integration-provider-registry.service";
import {
  MAIL_OAUTH_RECONNECT_REQUIRED,
  MailOAuthTokenService,
} from "../application/services/mail-oauth-token.service";
import {
  CompleteMailOAuthUseCase,
  type CompleteMailOAuthResult,
} from "../application/use-cases/complete-mail-oauth.usecase";
import { HttpMailOAuthProviderAdapter } from "../infrastructure/oauth/http-mail-oauth-provider.adapter";
import {
  MAIL_OAUTH_STATE_TTL_MS,
  MailOAuthStateCodec,
} from "../infrastructure/oauth/mail-oauth-state.codec";
import { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";
import { PlatformMailCredentialsService } from "../infrastructure/providers/platform-mail-credentials.service";
import { FakeMailOAuthServer, fakeMailOAuthEnv } from "./mail-oauth-fakes";

const NOW = new Date("2026-12-19T12:00:00.000Z");
const clock = (now = NOW): ClockPort => ({ now: () => now }) as ClockPort;

class InMemoryConnections implements IntegrationConnectionRepositoryPort {
  readonly rows = new Map<string, IntegrationConnectionEntity>();
  async findResendRecipientTenants() {
    return [];
  }
  async create(connection: IntegrationConnectionEntity) {
    this.rows.set(connection.toObject().id, new IntegrationConnectionEntity(connection.toObject()));
  }
  async update(connection: IntegrationConnectionEntity) {
    await this.create(connection);
  }
  async updateIfUnchanged(
    connection: IntegrationConnectionEntity,
    expected: ReturnType<IntegrationConnectionEntity["toObject"]>
  ) {
    const current = this.rows.get(connection.toObject().id)?.toObject();
    if (
      !current ||
      current.updatedAt.getTime() !== expected.updatedAt.getTime() ||
      current.status !== expected.status ||
      (current.secretEncrypted ?? null) !== (expected.secretEncrypted ?? null) ||
      JSON.stringify(current.config) !== JSON.stringify(expected.config)
    ) {
      return false;
    }
    await this.create(connection);
    return true;
  }
  async updateWorkspaceStatus() {}
  async replaceCredentialsIfUnchanged(input: {
    tenantId: string;
    id: string;
    expectedSecretEncrypted: string;
    secretEncrypted?: string;
    status?: IntegrationConnectionStatus;
  }) {
    const row = this.rows.get(input.id);
    const value = row?.toObject();
    if (!row || value?.tenantId !== input.tenantId) {
      return false;
    }
    if (value.secretEncrypted !== input.expectedSecretEncrypted) {
      return false;
    }
    row.update({ secretEncrypted: input.secretEncrypted, status: input.status });
    return true;
  }
  async findById(tenantId: string, id: string) {
    const row = this.rows.get(id);
    return row && row.toObject().tenantId === tenantId
      ? new IntegrationConnectionEntity(row.toObject())
      : null;
  }
  async list(tenantId: string, filter: { workspaceId?: string; kind?: IntegrationKind }) {
    return [...this.rows.values()]
      .map((row) => new IntegrationConnectionEntity(row.toObject()))
      .filter(
        (row) =>
          row.toObject().tenantId === tenantId &&
          (!filter.workspaceId || row.toObject().workspaceId === filter.workspaceId) &&
          (!filter.kind || row.toObject().kind === filter.kind)
      );
  }
  async findActiveByKind() {
    return null;
  }
}

function setup(options: { now?: Date } = {}) {
  const env = fakeMailOAuthEnv();
  const server = new FakeMailOAuthServer();
  const repository = new InMemoryConnections();
  const secrets = new IntegrationSecretsService(env);
  const provider = new HttpMailOAuthProviderAdapter(env, server.fetch);
  const state = new MailOAuthStateCodec(env);
  const audit: AuditPort = { log: vi.fn(async () => undefined) };
  const uow: UnitOfWorkPort = {
    withinTransaction: async (fn) => fn({} as TransactionContext),
  };
  const complete = new CompleteMailOAuthUseCase(
    repository,
    provider,
    state,
    secrets,
    audit,
    uow,
    clock(options.now)
  );
  const tokens = new MailOAuthTokenService(
    repository,
    provider,
    secrets,
    new IntegrationProviderRegistryService(),
    clock(options.now)
  );
  const resolver = new IntegrationConnectionResolverService(
    repository,
    secrets,
    new PlatformMailCredentialsService(env)
  );
  return { env, server, repository, secrets, provider, state, audit, complete, tokens, resolver };
}

/** The value the starting browser keeps, and the binding the start route receives. */
const PROOF = "synthetic-browser-proof-".padEnd(43, "x");
const BINDING = createHash("sha256").update(PROOF).digest("base64url");

const flow = {
  kind: "google_gmail" as const,
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  userId: "user-a",
  connectionId: null,
  browserBinding: BINDING,
};
const caller = { tenantId: "tenant-a", workspaceId: "workspace-a", userId: "user-a" };

/** Runs start → consent → callback → complete against the fake provider. */
async function connect(
  t: ReturnType<typeof setup>,
  kind: "google_gmail" | "microsoft_graph_mail" = "google_gmail",
  connectionId: string | null = null,
  options: { issuedAt?: Date; caller?: typeof caller; proof?: string } = {}
): Promise<CompleteMailOAuthResult> {
  const issued = t.state.issue({ ...flow, kind, connectionId }, options.issuedAt ?? NOW);
  const code = t.server.issueCode(issued.codeChallenge);
  const callback = t.complete.callback({ kind, state: issued.state, code });
  if (!("ticket" in callback)) {
    return callback;
  }
  return t.complete.complete(
    {
      kind,
      workspaceId: "workspace-a",
      ticket: callback.ticket,
      browserProof: options.proof ?? PROOF,
    },
    options.caller ?? caller
  );
}

describe("mail OAuth state", () => {
  it("round-trips tenant, workspace, user and the PKCE verifier", () => {
    const { state } = setup();
    const issued = state.issue(flow, NOW);
    const opened = state.open(issued.state, "google_gmail", NOW);
    expect(opened).toMatchObject(flow);
    expect(opened.issuedAt).toBe(NOW.getTime());
    expect(opened.expiresAt).toBe(NOW.getTime() + MAIL_OAUTH_STATE_TTL_MS);
    expect(createHash("sha256").update(opened.codeVerifier).digest("base64url")).toBe(
      issued.codeChallenge
    );
    // The verifier is not readable from the state that travels through the browser.
    expect(Buffer.from(issued.state, "base64url").toString("latin1")).not.toContain(
      opened.codeVerifier
    );
  });

  it("rejects tampered, foreign-key, other-provider and expired state", () => {
    const { state } = setup();
    const issued = state.issue(flow, NOW).state;
    const tampered = Buffer.from(issued, "base64url");
    tampered[tampered.length - 1] ^= 1;
    const reasons = (value: string, kind = "google_gmail" as const, now = NOW) => {
      try {
        state.open(value, kind, now);
        return "accepted";
      } catch (error) {
        return error instanceof MailOAuthStateError ? error.reason : "other";
      }
    };
    expect(reasons(tampered.toString("base64url"))).toBe("invalid");
    expect(reasons("not a state")).toBe("invalid");
    expect(reasons("")).toBe("invalid");
    const other = new MailOAuthStateCodec(
      fakeMailOAuthEnv({ INTEGRATIONS_SECRET_KEY: "another-key" })
    );
    expect(() => other.open(issued, "google_gmail", NOW)).toThrow(MailOAuthStateError);
    expect(() => state.open(issued, "microsoft_graph_mail", NOW)).toThrow(MailOAuthStateError);
    expect(
      reasons(issued, "google_gmail", new Date(NOW.getTime() + MAIL_OAUTH_STATE_TTL_MS + 1))
    ).toBe("expired");
  });

  it("uses a key separate from the stored-credential key", () => {
    const { state, secrets } = setup();
    const issued = state.issue(flow, NOW).state;
    expect(() => secrets.decrypt(issued)).toThrow();
  });
});

describe("mail OAuth provider adapter", () => {
  it("asks Google for offline mail access with PKCE and Microsoft for its configured tenant", () => {
    const { provider } = setup();
    const google = new URL(
      provider.authorizationUrl("google_gmail", { state: "s", codeChallenge: "c" })
    );
    expect(google.origin + google.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(google.searchParams)).toMatchObject({
      client_id: "synthetic-google-client",
      redirect_uri: "https://api.example.test/integrations/oauth/google_gmail/callback",
      response_type: "code",
      state: "s",
      code_challenge: "c",
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    });
    expect(google.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/gmail.send"
    );
    const microsoft = new URL(
      provider.authorizationUrl("microsoft_graph_mail", {
        state: "s",
        codeChallenge: "c",
        loginHint: "owner@example.test",
      })
    );
    expect(microsoft.origin + microsoft.pathname).toBe(
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize"
    );
    expect(microsoft.searchParams.get("scope")).toContain("offline_access");
    expect(microsoft.searchParams.get("login_hint")).toBe("owner@example.test");
  });

  it("is unconfigured without a client secret", () => {
    const provider = new HttpMailOAuthProviderAdapter(
      fakeMailOAuthEnv({ GOOGLE_MAIL_OAUTH_CLIENT_SECRET: undefined }),
      new FakeMailOAuthServer().fetch
    );
    expect(provider.isConfigured("google_gmail")).toBe(false);
    expect(provider.isConfigured("microsoft_graph_mail")).toBe(true);
  });

  it("exchanges a code with the verifier and client credentials", async () => {
    const { provider, server } = setup();
    const verifier = "v".repeat(64);
    const code = server.issueCode(createHash("sha256").update(verifier).digest("base64url"));
    const grant = await provider.exchangeCode("google_gmail", { code, codeVerifier: verifier });
    expect(grant.refreshToken).toMatch(/^synthetic-refresh-/);
    expect(grant.expiresInSeconds).toBe(3599);
    const request = server.requests.at(-1)!;
    expect(request.url).toBe("https://oauth2.googleapis.com/token");
    expect(request.form).toMatchObject({
      grant_type: "authorization_code",
      code_verifier: verifier,
      client_id: "synthetic-google-client",
      client_secret: "synthetic-google-secret",
    });
    await expect(
      provider.exchangeCode("google_gmail", { code, codeVerifier: verifier })
    ).rejects.toMatchObject({ name: "MailOAuthGrantRevokedError" });
  });

  it("checks granted scopes, including Microsoft's short scope names", () => {
    expect(missingMailScopes("microsoft_graph_mail", ["openid", "mail.send", "Mail.Read"])).toEqual(
      []
    );
    expect(
      missingMailScopes("google_gmail", ["https://www.googleapis.com/auth/gmail.send"])
    ).toEqual([]);
    expect(missingMailScopes("google_gmail", ["openid"])).toEqual([
      "https://www.googleapis.com/auth/gmail.send",
    ]);
  });

  it("never reads a Gmail account connected by signing in", () => {
    // Accounts connected before the read scope was dropped still carry it.
    const signedIn = {
      accountAddress: "owner@example.test",
      oauthScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    };
    expect(mailConnectionReadsInbox("google_gmail", signedIn)).toBe(false);
    expect(mailConnectionReadsInbox("google_gmail", {})).toBe(true);
    expect(mailConnectionReadsInbox("microsoft_graph_mail", signedIn)).toBe(true);
    expect(mailConnectionReadsInbox("resend", {})).toBe(false);
  });
});

describe("mail OAuth callback", () => {
  it("stores encrypted access and refresh tokens and the account address", async () => {
    const t = setup();
    const result = await connect(t);
    expect(result.result).toBe("connected");
    const row = t.repository.rows.get(result.connectionId!)!.toObject();
    expect(row).toMatchObject({
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      kind: "google_gmail",
      authMethod: "oauth2",
      status: "active",
      displayName: "owner@example.test",
    });
    expect(row.config).toMatchObject({ accountAddress: "owner@example.test" });
    expect(typeof row.config.oauthCredentialId).toBe("string");
    expect(row.secretEncrypted).not.toContain("synthetic-");
    const tokens = parseStoredMailOAuthTokens(t.secrets.decrypt(row.secretEncrypted!));
    expect(tokens).toMatchObject({
      accessToken: expect.stringMatching(/^synthetic-access-google-/),
      refreshToken: expect.stringMatching(/^synthetic-refresh-google-/),
      expiresAt: new Date(NOW.getTime() + 3599_000).toISOString(),
    });
    expect(t.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: "integrations.mail_oauth.connected", userId: "user-a" }),
      expect.anything()
    );
  });

  it("reports denial, forged state, missing scopes and wrong accounts", async () => {
    const t = setup();
    const issued = t.state.issue(flow, NOW);
    expect(
      t.complete.callback({ kind: "google_gmail", state: issued.state, error: "access_denied" })
    ).toEqual({ result: "denied" });
    expect(t.complete.callback({ kind: "google_gmail", state: "forged", code: "x" })).toEqual({
      result: "expired",
    });
    expect(
      t.complete.callback({ kind: "microsoft_graph_mail", state: issued.state, code: "x" })
    ).toEqual({ result: "expired" });

    const narrow = setup();
    narrow.server.grantedScopes = "openid https://www.googleapis.com/auth/userinfo.email";
    expect((await connect(narrow)).result).toBe("missing_scope");
    expect(narrow.repository.rows.size).toBe(0);

    const noOffline = setup();
    noOffline.server.issueRefreshToken = false;
    expect((await connect(noOffline)).result).toBe("failed");

    const first = await connect(t);
    t.server.address = "someone-else@example.test";
    expect((await connect(t, "google_gmail", first.connectionId!)).result).toBe("account_mismatch");
    expect(t.repository.rows.size).toBe(1);
  });

  it("hands the browser a sealed ticket, never the authorization code", () => {
    const t = setup();
    const issued = t.state.issue(flow, NOW);
    const callback = t.complete.callback({
      kind: "google_gmail",
      state: issued.state,
      code: "synthetic-code-visible",
    });
    expect("ticket" in callback && callback.ticket).toBeTruthy();
    const ticket = "ticket" in callback ? callback.ticket : "";
    expect(Buffer.from(ticket, "base64url").toString("latin1")).not.toContain("synthetic-code");
    expect(t.state.openTicket(ticket, "google_gmail", NOW).code).toBe("synthetic-code-visible");
    expect(() => t.state.openTicket(ticket, "microsoft_graph_mail", NOW)).toThrow(
      MailOAuthStateError
    );
    expect(() => t.state.open(ticket, "google_gmail", NOW)).toThrow(MailOAuthStateError);
  });

  it("completes only for the user, workspace and browser that started the sign-in", async () => {
    for (const options of [
      { proof: "another-browser-proof".padEnd(43, "y") },
      { caller: { ...caller, userId: "user-b" } },
      { caller: { ...caller, workspaceId: "workspace-b" } },
      { caller: { ...caller, tenantId: "tenant-b" } },
    ]) {
      const t = setup();
      expect((await connect(t, "google_gmail", null, options)).result).toBe("session_mismatch");
      // The code was never exchanged, so a forwarded consent link stores nothing.
      expect(t.server.requests).toHaveLength(0);
      expect(t.repository.rows.size).toBe(0);
    }
  });

  it("refuses a sign-in started before the account was disconnected", async () => {
    const t = setup();
    const first = await connect(t);
    const row = t.repository.rows.get(first.connectionId!)!;
    row.update({
      status: "disabled",
      secretEncrypted: null,
      config: { ...row.toObject().config, oauthDisconnectedAt: NOW.toISOString() },
    });
    const earlier = new Date(NOW.getTime() - 60_000);
    expect(
      (await connect(t, "google_gmail", first.connectionId!, { issuedAt: earlier })).result
    ).toBe("expired");
    expect(t.repository.rows.get(first.connectionId!)!.toObject().status).toBe("disabled");
    // A sign-in started after the disconnect reconnects the same connection.
    const later = new Date(NOW.getTime() + 1);
    const again = await connect(t, "google_gmail", null, { issuedAt: later });
    expect(again).toMatchObject({ result: "connected", connectionId: first.connectionId });
    expect(t.repository.rows.get(first.connectionId!)!.toObject().config).not.toHaveProperty(
      "oauthDisconnectedAt"
    );
  });

  it("does not overwrite a disconnect committed in the same millisecond", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      const t = setup();
      const first = await connect(t);
      const repository = t.repository;
      const original = repository.list.bind(repository);
      repository.list = async (...args) => {
        const rows = await original(...args);
        // Frozen clock: the disconnect leaves `updatedAt` exactly as the sign-in read it.
        repository.rows
          .get(first.connectionId!)!
          .update({ status: "disabled", secretEncrypted: null });
        return rows;
      };
      expect((await connect(t)).result).toBe("failed");
      expect(repository.rows.get(first.connectionId!)!.toObject()).toMatchObject({
        status: "disabled",
        secretEncrypted: null,
        updatedAt: NOW,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not overwrite a connection changed while the sign-in was being stored", async () => {
    const t = setup();
    const first = await connect(t);
    const repository = t.repository;
    const original = repository.list.bind(repository);
    // A disconnect commits between reading the target and writing it.
    repository.list = async (...args) => {
      const rows = await original(...args);
      repository.rows
        .get(first.connectionId!)!
        .update({ status: "disabled", secretEncrypted: null });
      return rows;
    };
    await new Promise((resolve) => setTimeout(resolve, 2));
    expect((await connect(t)).result).toBe("failed");
    expect(repository.rows.get(first.connectionId!)!.toObject()).toMatchObject({
      status: "disabled",
      secretEncrypted: null,
    });
  });

  it("reconnecting the same account updates its connection with a new credential", async () => {
    const t = setup();
    const first = await connect(t);
    const before = t.repository.rows.get(first.connectionId!)!.toObject().config;
    const again = await connect(t);
    expect(again.connectionId).toBe(first.connectionId);
    expect(t.repository.rows.size).toBe(1);
    const after = t.repository.rows.get(first.connectionId!)!.toObject().config;
    expect(after.oauthCredentialId).not.toBe(before.oauthCredentialId);
  });
});

describe("mail OAuth token refresh", () => {
  async function connected(now = NOW) {
    const t = setup({ now });
    const { connectionId } = await connect(t, "microsoft_graph_mail");
    const entity = () => t.repository.rows.get(connectionId!)!;
    const secret = () => t.secrets.decrypt(entity().toObject().secretEncrypted!);
    return { ...t, entity, secret };
  }

  it("uses a fresh token without contacting the provider", async () => {
    const t = await connected();
    const requests = t.server.requests.length;
    const token = await t.tokens.accessToken(t.entity(), t.secret());
    expect(token).toBe(parseStoredMailOAuthTokens(t.secret())!.accessToken);
    expect(t.server.requests).toHaveLength(requests);
  });

  it("refreshes an expiring token without changing the mailbox fingerprint", async () => {
    const t = await connected();
    const later = new Date(NOW.getTime() + 3600_000);
    const tokens = new MailOAuthTokenService(
      t.repository,
      t.provider,
      t.secrets,
      new IntegrationProviderRegistryService(),
      clock(later)
    );
    const before = t.resolver.fingerprint(t.entity());
    const oldTokens = parseStoredMailOAuthTokens(t.secret())!;
    const token = await tokens.accessToken(t.entity(), t.secret());
    const stored = parseStoredMailOAuthTokens(t.secret())!;
    expect(token).not.toBe(oldTokens.accessToken);
    expect(stored.accessToken).toBe(token);
    expect(stored.refreshToken).not.toBe(oldTokens.refreshToken);
    expect(t.server.requests.at(-1)!.form).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: oldTokens.refreshToken,
    });
    expect(t.resolver.fingerprint(t.entity())).toBe(before);
    expect(t.entity().toObject().status).toBe("active");
  });

  it("keeps the previous refresh token when the provider does not rotate it", async () => {
    const t = await connected();
    t.server.rotateRefreshTokens = false;
    const old = parseStoredMailOAuthTokens(t.secret())!.refreshToken;
    const tokens = new MailOAuthTokenService(
      t.repository,
      t.provider,
      t.secrets,
      new IntegrationProviderRegistryService(),
      clock(new Date(NOW.getTime() + 3600_000))
    );
    await tokens.accessToken(t.entity(), t.secret());
    expect(parseStoredMailOAuthTokens(t.secret())!.refreshToken).toBe(old);
  });

  it("marks the connection invalid when consent was revoked", async () => {
    const t = await connected();
    t.server.revokedRefreshTokens.add(parseStoredMailOAuthTokens(t.secret())!.refreshToken);
    const before = t.resolver.fingerprint(t.entity());
    const tokens = new MailOAuthTokenService(
      t.repository,
      t.provider,
      t.secrets,
      new IntegrationProviderRegistryService(),
      clock(new Date(NOW.getTime() + 3600_000))
    );
    await expect(tokens.accessToken(t.entity(), t.secret())).rejects.toMatchObject({
      code: MAIL_OAUTH_RECONNECT_REQUIRED,
      message: expect.stringContaining("Reconnect"),
    });
    expect(t.entity().toObject().status).toBe("invalid");
    // Approval does not survive a revoked consent.
    expect(t.resolver.fingerprint(t.entity())).not.toBe(before);
  });

  it("leaves the connection active on a transient provider error", async () => {
    const t = await connected();
    t.server.failNextTokenRequestWith = 503;
    const tokens = new MailOAuthTokenService(
      t.repository,
      t.provider,
      t.secrets,
      new IntegrationProviderRegistryService(),
      clock(new Date(NOW.getTime() + 3600_000))
    );
    await expect(tokens.accessToken(t.entity(), t.secret())).rejects.toMatchObject({
      code: "ExternalService:microsoft_graph_mail",
    });
    expect(t.entity().toObject().status).toBe("active");
  });

  it("uses a concurrent refresh's token instead of overwriting it", async () => {
    const t = await connected();
    const later = new Date(NOW.getTime() + 3600_000);
    const stale = new IntegrationConnectionEntity(t.entity().toObject());
    const staleSecret = t.secret();
    const tokens = new MailOAuthTokenService(
      t.repository,
      t.provider,
      t.secrets,
      new IntegrationProviderRegistryService(),
      clock(later)
    );
    const winner = await tokens.accessToken(t.entity(), t.secret());
    const loser = await tokens.accessToken(stale, staleSecret);
    expect(loser).toBe(winner);
  });

  it("never refreshes a hand-entered secret, even one shaped like stored tokens", async () => {
    const t = setup();
    const bundle = serializeMailOAuthTokens({
      type: "oauth2",
      credentialId: "credential-forged",
      accessToken: "synthetic-manual-access",
      refreshToken: "synthetic-manual-refresh",
      expiresAt: "2020-01-01T00:00:00.000Z",
      scopes: [],
    });
    for (const config of [{}, { oauthCredentialId: "credential-other" }]) {
      const entity = new IntegrationConnectionEntity({
        id: "manual-bundle",
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
        kind: "google_gmail",
        authMethod: "oauth2",
        status: "active",
        config,
        secretEncrypted: t.secrets.encrypt(bundle),
        createdAt: NOW,
        updatedAt: NOW,
      });
      expect(await t.tokens.accessToken(entity, bundle)).toBe("synthetic-manual-access");
    }
    expect(t.server.requests).toHaveLength(0);
  });

  it("uses a hand-entered token as it is", async () => {
    const t = setup();
    const entity = new IntegrationConnectionEntity({
      id: "manual",
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      kind: "google_gmail",
      authMethod: "oauth2",
      status: "active",
      config: {},
      secretEncrypted: t.secrets.encrypt("synthetic-manual-token"),
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(await t.tokens.accessToken(entity, "synthetic-manual-token")).toBe(
      "synthetic-manual-token"
    );
    expect(t.server.requests).toHaveLength(0);
  });
});

describe("connection fingerprint", () => {
  it("still covers the stored secret of connections not made by signing in", () => {
    const t = setup();
    const entity = new IntegrationConnectionEntity({
      id: "manual",
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      kind: "resend",
      authMethod: "api_key",
      status: "active",
      config: { fromAddress: "sales@example.test" },
      secretEncrypted: "one",
      createdAt: NOW,
      updatedAt: NOW,
    });
    const before = t.resolver.fingerprint(entity);
    entity.update({ secretEncrypted: "two" });
    expect(t.resolver.fingerprint(entity)).not.toBe(before);
  });

  it("changes when a signed-in connection loses its tokens", () => {
    const t = setup();
    const tokens = serializeMailOAuthTokens({
      type: "oauth2",
      credentialId: "credential-1",
      accessToken: "a",
      refreshToken: "r",
      expiresAt: NOW.toISOString(),
      scopes: [],
    });
    const entity = new IntegrationConnectionEntity({
      id: "signed-in",
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      kind: "google_gmail",
      authMethod: "oauth2",
      status: "active",
      config: { oauthCredentialId: "credential-1" },
      secretEncrypted: t.secrets.encrypt(tokens),
      createdAt: NOW,
      updatedAt: NOW,
    });
    const before = t.resolver.fingerprint(entity);
    entity.update({ secretEncrypted: null });
    expect(t.resolver.fingerprint(entity)).not.toBe(before);
  });
});

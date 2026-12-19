import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CrmMailboxPolicyViewSchema,
  StartMailOAuthOutputSchema,
  type CrmMailboxPolicyView,
} from "@corely/contracts";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CrmMailModule } from "../../crm-mail/crm-mail.module";
import { IntegrationConnectionEntity } from "../domain/integration-connection.entity";
import {
  parseStoredMailOAuthTokens,
  serializeMailOAuthTokens,
} from "../domain/mail-oauth-credentials";
import { MailOAuthTokenService } from "../application/services/mail-oauth-token.service";
import { HttpMailOAuthProviderAdapter } from "../infrastructure/oauth/http-mail-oauth-provider.adapter";
import { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";
import { FakeMailOAuthServer, fakeMailOAuthEnv } from "./mail-oauth-fakes";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("CRM mail OAuth callback (PostgreSQL)", () => {
  let t: ImportTestContext;
  const server = new FakeMailOAuthServer();
  beforeAll(async () => {
    // The real adapter, talking to an in-memory provider instead of Google.
    const adapter = new HttpMailOAuthProviderAdapter(fakeMailOAuthEnv(), server.fetch);
    t = await createImportTestContext([CrmMailModule], (builder) =>
      builder.overrideProvider(HttpMailOAuthProviderAdapter).useValue(adapter)
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  async function start(auth: Record<string, string>, workspaceId: string) {
    const body = StartMailOAuthOutputSchema.parse(
      (
        await t.api
          .post("/integrations/oauth/google_gmail/start")
          .set(auth)
          .send({ workspaceId })
          .expect(200)
      ).body
    );
    const url = new URL(body.authorizationUrl);
    return {
      state: url.searchParams.get("state")!,
      code: server.issueCode(url.searchParams.get("code_challenge")!),
    };
  }

  /** The provider redirects the browser here; the request carries no session. */
  async function callback(query: Record<string, string>) {
    const response = await t.api.get("/integrations/oauth/google_gmail/callback").query(query);
    expect(response.headers["cache-control"]).toBe("no-store");
    if (response.status === 303) {
      const location = new URL(response.headers.location as string);
      expect(location.pathname).toBe("/crm/settings/email");
      expect(location.searchParams.get("mailProvider")).toBe("google_gmail");
      expect(location.search).not.toContain("synthetic");
      return location.searchParams.get("mailOauth");
    }
    expect(response.status).toBe(200);
    return (response.body as { result: string }).result;
  }

  async function policy(auth: Record<string, string>, mailboxId: string) {
    return CrmMailboxPolicyViewSchema.parse(
      (
        await t.api
          .get("/crm/mailboxes/" + mailboxId + "/policy")
          .set(auth)
          .expect(200)
      ).body
    );
  }

  it("stores an encrypted Gmail connection, keeps approval across refresh, and disconnects", async () => {
    const owner = await t.org("mail-oauth-owner");
    const other = await t.org("mail-oauth-other");
    server.address = "Owner.Sales@Example.Test";

    // Starting requires the caller's own workspace.
    await t.api
      .post("/integrations/oauth/google_gmail/start")
      .set(owner.auth)
      .send({ workspaceId: other.workspaceId })
      .expect(403);
    await t.api.post("/integrations/oauth/google_gmail/start").send({}).expect(401);

    const flow = await start(owner.auth, owner.workspaceId);
    expect(await callback({ state: flow.state + "x", code: flow.code })).toBe("expired");
    expect(await callback({ state: flow.state, code: flow.code })).toBe("connected");
    // A replayed callback cannot reuse the code or create a second connection.
    expect(await callback({ state: flow.state, code: flow.code })).toBe("failed");

    const rows = await t.db.client.integrationConnection.findMany({
      where: { tenantId: owner.tenantId },
    });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      workspaceId: owner.workspaceId,
      kind: "GOOGLE_GMAIL",
      authMethod: "OAUTH2",
      status: "ACTIVE",
      displayName: "owner.sales@example.test",
    });
    expect(row.configJson).toMatchObject({ accountAddress: "owner.sales@example.test" });
    expect(row.secretEncrypted).toBeTruthy();
    expect(row.secretEncrypted).not.toContain("synthetic");
    const secrets = t.module.get(IntegrationSecretsService);
    const tokens = parseStoredMailOAuthTokens(secrets.decrypt(row.secretEncrypted!));
    expect(tokens?.accessToken).toMatch(/^synthetic-access-google-/);
    expect(tokens?.refreshToken).toMatch(/^synthetic-refresh-google-/);
    expect(
      await t.db.client.auditLog.count({
        where: {
          tenantId: owner.tenantId,
          action: "integrations.mail_oauth.connected",
          entityId: row.id,
        },
      })
    ).toBe(1);
    // Another tenant never sees the connection.
    const foreign = (
      await t.api
        .get("/integrations/connections")
        .query({ workspaceId: other.workspaceId })
        .set(other.auth)
        .expect(200)
    ).body as { items: unknown[] };
    expect(foreign.items).toHaveLength(0);

    // A mailbox on the account, approved by its owner.
    const mailbox = (
      await t.api
        .post("/crm/mailboxes")
        .set(owner.auth)
        .send({
          workspaceId: owner.workspaceId,
          integrationConnectionId: row.id,
          address: "owner.sales@example.test",
        })
        .expect(201)
    ).body as { mailbox: { id: string } };
    const initial = await policy(owner.auth, mailbox.mailbox.id);
    await t.api
      .put("/crm/mailboxes/" + mailbox.mailbox.id + "/policy")
      .set(owner.auth)
      .send({
        expectedVersion: initial.version,
        connectionVersion: initial.connectionVersion,
        confirmed: true,
        idempotencyKey: "grant",
        enabled: true,
        readerUserIds: [owner.userId],
        senderUserIds: [owner.userId],
        blockedRecipients: [],
        allowRecordSharing: false,
        syncSince: null,
      })
      .expect(200);
    const approved: CrmMailboxPolicyView = await policy(owner.auth, mailbox.mailbox.id);
    expect(approved.requiresReapproval).toBe(false);

    // Let the access token expire, then refresh it the way send / sync do.
    await t.db.client.integrationConnection.update({
      where: { id: row.id },
      data: {
        secretEncrypted: secrets.encrypt(
          serializeMailOAuthTokens({ ...tokens!, expiresAt: "2020-01-01T00:00:00.000Z" })
        ),
      },
    });
    const expired = await t.db.client.integrationConnection.findUniqueOrThrow({
      where: { id: row.id },
    });
    const entity = new IntegrationConnectionEntity({
      id: expired.id,
      tenantId: expired.tenantId,
      workspaceId: expired.workspaceId,
      kind: "google_gmail",
      authMethod: "oauth2",
      status: "active",
      displayName: expired.displayName,
      config: expired.configJson as Record<string, unknown>,
      secretEncrypted: expired.secretEncrypted,
      createdAt: expired.createdAt,
      updatedAt: expired.updatedAt,
    });
    const refreshed = await t.module
      .get(MailOAuthTokenService)
      .accessToken(entity, secrets.decrypt(expired.secretEncrypted!));
    expect(refreshed).not.toBe(tokens?.accessToken);
    const stored = await t.db.client.integrationConnection.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(parseStoredMailOAuthTokens(secrets.decrypt(stored.secretEncrypted!))?.accessToken).toBe(
      refreshed
    );
    const afterRefresh = await policy(owner.auth, mailbox.mailbox.id);
    expect(afterRefresh.requiresReapproval).toBe(false);
    expect(afterRefresh.connectionVersion).toBe(approved.connectionVersion);

    // Another tenant cannot disconnect it; the owner can, which voids mailbox approval.
    await t.api
      .post("/integrations/oauth/connections/" + row.id + "/disconnect")
      .set(other.auth)
      .expect(404);
    await t.api
      .post("/integrations/oauth/connections/" + row.id + "/disconnect")
      .set(owner.auth)
      .expect(200);
    const disconnected = await t.db.client.integrationConnection.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(disconnected).toMatchObject({ status: "DISABLED", secretEncrypted: null });
    expect(disconnected.configJson).toMatchObject({ accountAddress: "owner.sales@example.test" });
    const afterDisconnect = await policy(owner.auth, mailbox.mailbox.id);
    expect(afterDisconnect.requiresReapproval).toBe(true);
    expect(afterDisconnect.connectionStatus).toBe("disabled");
  });

  it("reports which providers are configured", async () => {
    const owner = await t.org("mail-oauth-providers");
    const body = (await t.api.get("/integrations/oauth/providers").set(owner.auth).expect(200))
      .body as { providers: Array<{ kind: string; configured: boolean }> };
    expect(body.providers).toEqual([
      { kind: "google_gmail", configured: true },
      { kind: "microsoft_graph_mail", configured: true },
    ]);
  });
});

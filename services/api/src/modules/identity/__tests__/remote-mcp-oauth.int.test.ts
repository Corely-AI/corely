import supertest from "supertest";
import { describe, expect, it } from "vitest";
import { PrismaUnitOfWork } from "@corely/data";
import {
  RemoteMcpConnectionsSchema,
  RemoteMcpConsentResultSchema,
  RemoteMcpConsentViewSchema,
} from "@corely/contracts";
import {
  createRemoteMcpTestContext,
  inspectorClient,
  sdkClient,
} from "../testkit/remote-mcp-test-context";
import { ssoTestOrigins, ssoTestProxyKey } from "../testkit/sso-test-context";

const routes = {
  authorization: "/oauth/mcp/authorize",
  token: "/oauth/mcp/token",
  connections: "/identity/mcp-connections",
} as const;

describe.skipIf(!process.env.SSO_TEST_DATABASE_URL)("Remote MCP authorization", () => {
  it("requires explicit invoice scopes and locks grant validation against revocation", async () => {
    const { fixture, client, browser, authQuery, authorize, preview, decide, exchange } =
      await openFixture(true, true);
    const { prisma, identity, userId, tenantId, workspace, membership } = fixture;
    try {
      const denied = await client
        .get(routes.authorization)
        .query({
          ...authQuery,
          client_id: inspectorClient.id,
          redirect_uri: inspectorClient.redirectUris[0],
        })
        .expect(302);
      expect(new URL(denied.headers.location).searchParams.get("error")).toBe("invalid_scope");

      const request = await authorize();
      expect((await preview(request)).canApprove).toBe(false);
      await prisma.rolePermissionGrant.createMany({
        data: ["sales.invoices.read", "sales.invoices.manage"].map((permissionKey) => ({
          tenantId,
          roleId: membership.roleId,
          permissionKey,
          effect: "ALLOW",
        })),
      });
      const consent = await preview(request);
      expect(consent).toMatchObject({
        canApprove: true,
        scopes: ["invoices.read", "invoices.write"],
      });
      const code = param(await decide(consent.approval), "code");
      const response = await exchange(code).expect(200);
      const principal = await identity.authenticate(`Bearer ${response.body.access_token}`);
      expect(principal.scopes).toEqual(["invoices.read", "invoices.write"]);
      const actor = { userId, tenantId, workspaceId: workspace.id };
      const check = () =>
        new PrismaUnitOfWork(prisma).withinTransaction((tx) =>
          identity.assertActiveGrant(actor, principal.grantId, "invoices.write", tx)
        );
      await expect(check()).resolves.toBeUndefined();
      await client.delete(`${routes.connections}/${principal.grantId}`).set(browser).expect(204);
      await expect(check()).rejects.toHaveProperty("status", 403);
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("exchanges one PKCE code for a narrowly scoped token and rechecks the active account and grant", async () => {
    const flow = await openFixture();
    const { fixture, client, browser, authorize, preview, decide, exchange } = flow;
    const { registrations, identity, workspace, otherWorkspace, workspaceMember, prisma } = fixture;
    try {
      const metadata = await client.get("/.well-known/oauth-protected-resource/mcp").expect(200);
      expect(metadata.body).toEqual({
        resource: registrations.resource,
        authorization_servers: [registrations.issuer],
        scopes_supported: ["tasks.read"],
        bearer_methods_supported: ["header"],
      });
      const issuer = await client
        .get("/.well-known/oauth-authorization-server/oauth/mcp")
        .expect(200);
      expect(issuer.body).toMatchObject({
        issuer: registrations.issuer,
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
        token_endpoint: registrations.issuer + "/token",
      });
      expect(identity.challenge()).toBe(
        `Bearer resource_metadata="${registrations.apiOrigin}/.well-known/oauth-protected-resource/mcp", scope="tasks.read"`
      );

      const request = await authorize();
      const consent = await preview(request);
      expect(consent).toMatchObject({
        clientName: inspectorClient.name,
        workspaceName: workspace.name,
        expiresInMinutes: 60,
        canApprove: true,
      });
      await client
        .post(routes.connections + "/decide")
        .set({ ...browser, "X-Workspace-Id": otherWorkspace.id })
        .send({ approval: consent.approval, decision: "allow" })
        .expect(403);
      const callback = await decide(consent.approval);
      expect(callback.origin).toBe("http://127.0.0.1:6276");
      expect(callback.searchParams.get("iss")).toBe(registrations.issuer);
      expect(callback.searchParams.get("state")).toBe(flow.state);
      const code = param(callback, "code");
      expect((await exchange(code, { code_verifier: "c".repeat(43) }).expect(400)).body).toEqual({
        error: "invalid_grant",
      });
      expect(
        (await exchange(code, { redirect_uri: sdkClient.redirectUris[0] }).expect(400)).body
      ).toEqual({
        error: "invalid_client",
      });
      expect(
        (
          await exchange(code, {
            client_id: sdkClient.id,
            redirect_uri: sdkClient.redirectUris[0],
          }).expect(400)
        ).body
      ).toEqual({
        error: "invalid_grant",
      });
      expect(
        (await exchange(code, { resource: registrations.apiOrigin + "/other" }).expect(400)).body
      ).toEqual({
        error: "invalid_target",
      });
      const responses = await Promise.all([exchange(code), exchange(code)]);
      expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
      const issued = responses.find((response) => response.status === 200);
      expect(issued?.headers["cache-control"]).toBe("no-store");
      expect(issued?.body).toMatchObject({
        token_type: "Bearer",
        expires_in: 3600,
        scope: "tasks.read",
      });
      const bearer = `Bearer ${issued?.body.access_token}`;
      const principal = await identity.authenticate(bearer);
      expect(principal).toEqual({
        userId: fixture.userId,
        tenantId: fixture.tenantId,
        workspaceId: workspace.id,
        roleIds: [fixture.membership.roleId],
        grantId: expect.any(String),
        scopes: ["tasks.read"],
      });
      const joins = RemoteMcpConnectionsSchema.parse(
        (await client.get(routes.connections).set(browser).expect(200)).body
      );
      expect(joins.connections).toEqual([
        {
          id: principal.grantId,
          clientName: inspectorClient.name,
          expiresAt: expect.any(String),
          scopes: ["tasks.read"],
        },
      ]);
      for (const invalid of [undefined, browser.Authorization, `Bearer ${code}`]) {
        await expect(identity.authenticate(invalid)).rejects.toMatchObject({ status: 401 });
      }
      const foreignIssuer = fixture.createIdentity("https://different.corely.test").identity;
      await expect(foreignIssuer.authenticate(bearer)).rejects.toMatchObject({ status: 401 });
      await expect(
        fixture.createIdentity(registrations.apiOrigin, false).identity.authenticate(bearer)
      ).rejects.toMatchObject({ status: 404 });
      await client
        .get(routes.connections)
        .set({ ...browser, Authorization: bearer })
        .expect(401);
      const stored = await prisma.extKv.findFirstOrThrow({
        where: {
          tenantId: fixture.tenantId,
          moduleId: "identity-remote-mcp",
          key: principal.grantId,
        },
      });
      if (!stored.value || typeof stored.value !== "object" || Array.isArray(stored.value)) {
        throw new Error("Stored grant must be an object");
      }
      await prisma.extKv.update({
        where: { id: stored.id },
        data: { value: { ...stored.value, scope: "tasks.write" } },
      });
      await expect(identity.authenticate(bearer)).rejects.toMatchObject({ status: 401 });
      await prisma.extKv.update({ where: { id: stored.id }, data: { value: stored.value } });

      await prisma.workspaceMembership.update({
        where: { id: workspaceMember.id },
        data: { status: "INVITED" },
      });
      await expect(identity.authenticate(bearer)).rejects.toMatchObject({ status: 401 });
      await prisma.workspaceMembership.update({
        where: { id: workspaceMember.id },
        data: { status: "ACTIVE" },
      });
      await prisma.user.update({ where: { id: fixture.userId }, data: { status: "INACTIVE" } });
      await expect(identity.authenticate(bearer)).rejects.toMatchObject({ status: 401 });
      await prisma.user.update({ where: { id: fixture.userId }, data: { status: "ACTIVE" } });

      const revokePath = `${routes.connections}/${principal.grantId}`;
      await client
        .delete(revokePath)
        .set({ ...browser, "X-Workspace-Id": otherWorkspace.id })
        .expect(404);
      await client
        .delete(revokePath)
        .set({ ...browser, Origin: "https://foreign.test" })
        .expect(403);
      await client.delete(revokePath).set(browser).expect(204);
      await client.delete(revokePath).set(browser).expect(204);
      await expect(identity.authenticate(bearer)).rejects.toMatchObject({ status: 401 });
      expect((await client.get(routes.connections).set(browser).expect(200)).body).toEqual({
        enabled: true,
        connections: [],
      });
      const audit = await prisma.auditLog.findMany({
        where: { tenantId: fixture.tenantId, entityId: principal.grantId },
        orderBy: { action: "asc" },
      });
      expect(audit.map(({ action }) => action)).toEqual([
        "identity.remote_mcp.issued",
        "identity.remote_mcp.revoked",
      ]);
      expect(JSON.stringify(audit)).not.toContain(code);
      expect(JSON.stringify(audit)).not.toContain(issued?.body.access_token);
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("rejects unregistered redirects, stale consent and codes, wrong permissions, and expired access", async () => {
    const { fixture, client, browser, authQuery, authorize, preview, decide, exchange } =
      await openFixture();
    try {
      const unregistered = await client
        .get(routes.authorization)
        .query({
          ...authQuery,
          redirect_uri: inspectorClient.redirectUris[0] + "/unregistered",
        })
        .expect(400);
      expect(unregistered.headers.location).toBeUndefined();
      const unscoped = await client
        .get(routes.authorization)
        .query({ ...authQuery, scope: "tasks.write" })
        .expect(302);
      expect(new URL(unscoped.headers.location).searchParams.get("error")).toBe("invalid_scope");
      const insecure = await client
        .get(routes.authorization)
        .query({ ...authQuery, code_challenge_method: "plain" })
        .expect(302);
      expect(new URL(insecure.headers.location).searchParams.get("error")).toBe("invalid_request");
      await client.get(`/w/synthetic${routes.authorization}`).query(authQuery).expect(404);
      await client
        .post(routes.token)
        .set("Origin", "https://foreign.test")
        .type("form")
        .send({})
        .expect(403);
      await client
        .post(routes.connections + "/preview")
        .set({ ...browser, Origin: "https://foreign.test" })
        .send({})
        .expect(403);

      const deniedRequest = await authorize();
      const deniedPreview = await preview(deniedRequest);
      await fixture.prisma.rolePermissionGrant.update({
        where: { id: fixture.permission.id },
        data: { effect: "DENY" },
      });
      expect((await preview(deniedRequest)).canApprove).toBe(false);
      await client
        .post(routes.connections + "/decide")
        .set(browser)
        .send({
          approval: deniedPreview.approval,
          decision: "allow",
        })
        .expect(403);
      const denied = await decide(deniedPreview.approval, "deny");
      expect(denied.searchParams.get("error")).toBe("access_denied");
      expect(denied.searchParams.has("code")).toBe(false);
      await client
        .post(routes.connections + "/decide")
        .set(browser)
        .send({
          approval: deniedPreview.approval,
          decision: "deny",
        })
        .expect(409);
      await fixture.prisma.rolePermissionGrant.update({
        where: { id: fixture.permission.id },
        data: { effect: "ALLOW" },
      });
      const unauthorizedCode = param(
        await decide((await preview(await authorize())).approval),
        "code"
      );
      await fixture.prisma.rolePermissionGrant.update({
        where: { id: fixture.permission.id },
        data: { effect: "DENY" },
      });
      expect((await exchange(unauthorizedCode).expect(400)).body).toEqual({
        error: "invalid_grant",
      });
      await fixture.prisma.rolePermissionGrant.update({
        where: { id: fixture.permission.id },
        data: { effect: "ALLOW" },
      });
      const staleCode = param(await decide((await preview(await authorize())).approval), "code");
      const staleConsent = await authorize();
      fixture.advance(301_000);
      await client
        .post(routes.connections + "/preview")
        .set(browser)
        .send({ request: staleConsent })
        .expect(400);
      expect((await exchange(staleCode).expect(400)).body).toEqual({ error: "invalid_grant" });
      const code = param(await decide((await preview(await authorize())).approval), "code");
      const {
        body: { access_token },
      } = await exchange(code).expect(200);
      fixture.advance(3601_000);
      await expect(fixture.identity.authenticate(`Bearer ${access_token}`)).rejects.toMatchObject({
        status: 401,
      });
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("turns off authorization, discovery, and new grants while retaining the Backoffice session", async () => {
    const { fixture, client, browser, authQuery } = await openFixture(false);
    try {
      await client.get("/.well-known/oauth-protected-resource/mcp").expect(404);
      await client.get("/.well-known/oauth-authorization-server/oauth/mcp").expect(404);
      await client.get(routes.authorization).query(authQuery).expect(404);
      await client.post(routes.token).type("form").send({}).expect(404);
      await client
        .post(routes.connections + "/decide")
        .set(browser)
        .send({})
        .expect(404);
      expect((await client.get(routes.connections).set(browser).expect(200)).body).toEqual({
        enabled: false,
        connections: [],
      });
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("reuses the host-session Backoffice principal and requires CSRF on consent", async () => {
    const { fixture, client, authorize } = await openFixture();
    try {
      const login = await fixture.login();
      const appSession = await fixture.service.callback(
        ssoTestOrigins.app,
        login.callback,
        login.handle
      );
      const headers = {
        "x-corely-sso-origin": ssoTestOrigins.app,
        "x-corely-sso-proxy-key": ssoTestProxyKey,
        "x-workspace-id": fixture.workspace.id,
        Origin: ssoTestOrigins.app,
        Cookie: `__Host-corely-session=${appSession.handle}`,
      };
      const bff = "/api/bff" + routes.connections;
      const boot = await client.get("/api/session/current").set(headers).expect(200);
      const request = await authorize();
      await client
        .post(bff + "/preview")
        .set(headers)
        .send({ request })
        .expect(401);
      const preview = await client
        .post(bff + "/preview")
        .set({
          ...headers,
          "x-csrf-token": boot.body.csrfToken,
        })
        .send({ request })
        .expect(200);
      expect(preview.body).toMatchObject({
        canApprove: true,
        workspaceName: fixture.workspace.name,
      });
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);
});

async function openFixture(enabled = true, invoiceScopes = false) {
  const fixture = await createRemoteMcpTestContext({ enabled, invoiceScopes });
  await fixture.app.init();
  const client = supertest(fixture.app.getHttpServer());
  const browser = {
    Authorization: `Bearer ${fixture.browserToken}`,
    Origin: "https://app.corely.test",
    "X-Workspace-Id": fixture.workspace.id,
  };
  const verifier = fixture.crypto.secret();
  const state = fixture.crypto.secret();
  const authQuery = {
    client_id: invoiceScopes ? sdkClient.id : inspectorClient.id,
    redirect_uri: invoiceScopes ? sdkClient.redirectUris[0] : inspectorClient.redirectUris[0],
    response_type: "code",
    scope: invoiceScopes ? "invoices.read invoices.write" : "tasks.read",
    resource: fixture.registrations.resource,
    code_challenge: fixture.crypto.challenge(verifier),
    code_challenge_method: "S256",
    state,
  };
  async function authorize() {
    const response = await client.get(routes.authorization).query(authQuery).expect(302);
    const redirect = new URL(response.headers.location);
    expect(redirect.origin).toBe("https://app.corely.test");
    expect(redirect.pathname).toBe("/settings/mcp-connections");
    expect(redirect.search).toBe("");
    return param(new URL("https://local.test/?" + redirect.hash.slice(1)), "request");
  }
  async function preview(request: string) {
    const response = await client
      .post(routes.connections + "/preview")
      .set(browser)
      .send({ request })
      .expect(200);
    return RemoteMcpConsentViewSchema.parse(response.body);
  }
  async function decide(approval: string, decision: "allow" | "deny" = "allow") {
    const response = await client
      .post(routes.connections + "/decide")
      .set(browser)
      .send({ approval, decision })
      .expect(200);
    return new URL(RemoteMcpConsentResultSchema.parse(response.body).redirectTo);
  }
  function exchange(code: string, overrides: Record<string, string> = {}) {
    return client
      .post(routes.token)
      .type("form")
      .send({
        client_id: authQuery.client_id,
        redirect_uri: authQuery.redirect_uri,
        resource: authQuery.resource,
        grant_type: "authorization_code",
        code_verifier: verifier,
        code,
        ...overrides,
      });
  }
  return { fixture, client, browser, state, authQuery, authorize, preview, decide, exchange };
}

function param(url: URL, name: string) {
  const value = url.searchParams.get(name);
  if (!value) {
    throw new Error(`Missing synthetic OAuth response parameter ${name}`);
  }
  return value;
}

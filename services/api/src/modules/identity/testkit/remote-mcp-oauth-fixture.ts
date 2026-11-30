import supertest from "supertest";
import { expect } from "vitest";
import { RemoteMcpConsentResultSchema, RemoteMcpConsentViewSchema } from "@corely/contracts";
import { createRemoteMcpTestContext, inspectorClient, sdkClient } from "./remote-mcp-test-context";

export const routes = {
  authorization: "/oauth/mcp/authorize",
  token: "/oauth/mcp/token",
  connections: "/identity/mcp-connections",
} as const;

export async function openFixture(enabled = true, invoiceScopes = false) {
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
  const registered = invoiceScopes ? sdkClient : inspectorClient;
  const authQuery = {
    client_id: registered.id,
    redirect_uri: registered.redirectUris[0],
    response_type: "code",
    scope: invoiceScopes ? "invoices.read invoices.write" : "tasks.read",
    resource: fixture.registrations.resource,
    code_challenge: fixture.crypto.challenge(verifier),
    code_challenge_method: "S256",
    state,
  };
  type OAuthParameters = Record<string, string | string[] | undefined>;
  async function authorize(overrides: OAuthParameters = {}) {
    const query = Object.fromEntries(
      Object.entries({ ...authQuery, ...overrides }).filter(([, value]) => value !== undefined)
    );
    const response = await client.get(routes.authorization).query(query).expect(302);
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
  function exchange(code: string, overrides: OAuthParameters = {}) {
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

export function param(url: URL, name: string) {
  const value = url.searchParams.get(name);
  if (!value) {
    throw new Error(`Missing synthetic OAuth response parameter ${name}`);
  }
  return value;
}

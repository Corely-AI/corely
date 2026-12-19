import { afterEach, describe, expect, it, vi } from "vitest";
import { ResendMailClient } from "@corely/integrations-resend";
import { MicrosoftGraphMailClient } from "@corely/integrations-microsoft-graph-mail";
import { IntegrationConnectionResolverService } from "../../integrations/application/services/integration-connection-resolver.service";
import { IntegrationsEmailProviderService } from "../../integrations/infrastructure/providers/integrations-email-provider.service";
import { IntegrationConnectionEntity } from "../../integrations/domain/integration-connection.entity";
import { IntegrationProviderRegistryService } from "../../integrations/application/services/integration-provider-registry.service";
import { PlatformMailCredentialsService } from "../../integrations/infrastructure/providers/platform-mail-credentials.service";
import type { EnvService } from "@corely/config";
import type { MailOAuthTokenService } from "../../integrations/application/services/mail-oauth-token.service";
afterEach(() => vi.unstubAllGlobals());
// Hand-entered OAuth tokens are used as they are; refresh is covered by mail-oauth tests.
const handEnteredTokens = {
  accessToken: async (_connection: unknown, secret: string | null) =>
    new IntegrationProviderRegistryService().getOauthAccessToken(secret ?? ""),
} as unknown as MailOAuthTokenService;

describe("Mail provider transport contracts", () => {
  it("rejects a rotated or inactive resolved credential before send or retrieval", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const connection = new IntegrationConnectionEntity({
      id: "connection",
      tenantId: "tenant",
      workspaceId: "workspace",
      kind: "google_gmail",
      authMethod: "oauth2",
      status: "active",
      config: {},
      secretEncrypted: "synthetic",
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    const resolver = {
      resolveById: vi.fn().mockResolvedValue({ connection, secret: "synthetic" }),
      fingerprint: vi.fn().mockReturnValue("current"),
    } as unknown as IntegrationConnectionResolverService;
    const service = new IntegrationsEmailProviderService(
      resolver,
      new IntegrationProviderRegistryService(),
      new PlatformMailCredentialsService({ EMAIL_PROVIDER: "resend" } as unknown as EnvService),
      handEnteredTokens
    );
    const scope = {
      tenantId: "tenant",
      connectionId: "connection",
      expectedConnectionFingerprint: "previous",
    };
    await expect(
      service.send({
        ...scope,
        to: ["customer@example.test"],
        subject: "Approved",
        text: "Synthetic",
      })
    ).rejects.toThrow("changed");
    await expect(service.sync(scope)).rejects.toThrow("changed");
    connection.update({ status: "disabled" });
    await expect(
      service.sync({ ...scope, expectedConnectionFingerprint: "current" })
    ).rejects.toThrow("inactive");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("transmits the stable Resend idempotency key", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "provider-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await new ResendMailClient().sendMail({
      apiKey: "synthetic",
      from: "sales@example.test",
      to: ["customer@example.test"],
      subject: "Approved",
      text: "Synthetic body",
      idempotencyKey: "crm-mail/stable-key",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("https://api.resend.com/emails");
    expect(fetch.mock.calls[0][1].headers).toMatchObject({
      "Idempotency-Key": "crm-mail/stable-key",
    });
  });
  it("accepts Graph's empty 202 response without a second request", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    expect(
      await new MicrosoftGraphMailClient().sendMail({
        accessToken: "synthetic",
        to: ["customer@example.test"],
        subject: "Approved",
        text: "Synthetic",
      })
    ).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("keeps configured Resend credentials on the provider origin", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "provider-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const connection = new IntegrationConnectionEntity({
      id: "connection",
      tenantId: "tenant",
      workspaceId: "workspace",
      kind: "resend",
      authMethod: "api_key",
      status: "active",
      displayName: "Synthetic",
      secretEncrypted: "synthetic",
      config: { baseUrl: "https://synthetic-untrusted.invalid" },
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    const client = new IntegrationProviderRegistryService().getMailClient(connection);
    if (!(client instanceof ResendMailClient)) throw new Error("Expected Resend transport");
    await client.sendMail({
      apiKey: "synthetic",
      from: "sales@example.test",
      to: ["customer@example.test"],
      subject: "Approved",
      text: "Synthetic",
    });
    expect(fetch.mock.calls[0][0]).toBe("https://api.resend.com/emails");
  });
});

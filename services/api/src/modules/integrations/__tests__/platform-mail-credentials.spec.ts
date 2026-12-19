import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CreateIntegrationConnectionInputSchema,
  PLATFORM_MAIL_CREDENTIALS,
  UpdateIntegrationConnectionInputSchema,
} from "@corely/contracts";
import type { EnvService } from "@corely/config";
import type { UseCaseContext } from "@corely/kernel";
import { CreateIntegrationConnectionUseCase } from "../application/use-cases/create-integration-connection.usecase";
import { UpdateIntegrationConnectionUseCase } from "../application/use-cases/update-integration-connection.usecase";
import type { IntegrationConnectionRepositoryPort } from "../application/ports/integration-connection-repository.port";
import { IntegrationConnectionResolverService } from "../application/services/integration-connection-resolver.service";
import { IntegrationProviderRegistryService } from "../application/services/integration-provider-registry.service";
import { IntegrationConnectionEntity } from "../domain/integration-connection.entity";
import { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";
import { IntegrationsEmailProviderService } from "../infrastructure/providers/integrations-email-provider.service";
import { PlatformMailCredentialsService } from "../infrastructure/providers/platform-mail-credentials.service";
import type { MailOAuthTokenService } from "../application/services/mail-oauth-token.service";

// Only the Corely operator tenant may send CRM mail with Corely's own Resend settings.
const env = {
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_synthetic_platform",
  RESEND_FROM: "Corely <hello@corely.example>",
  RESEND_REPLY_TO: "support@corely.example",
  CORELY_TENANT_ID: "tenant-corely",
} as unknown as EnvService;
const platformMail = new PlatformMailCredentialsService(env);
const secrets = new IntegrationSecretsService({
  INTEGRATIONS_SECRET_KEY: "synthetic-integration-key",
} as unknown as EnvService);
const context = (tenantId: string) =>
  ({ tenantId, workspaceId: "workspace-a", userId: "user-a" }) as UseCaseContext;
const platformConfig = {
  fromAddress: "sales@corely.example",
  credentials: PLATFORM_MAIL_CREDENTIALS,
};

function repository(existing: IntegrationConnectionEntity | null = null) {
  return {
    create: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    updateIfUnchanged: vi.fn(async () => true),
    findById: vi.fn(async () => existing),
  } as unknown as IntegrationConnectionRepositoryPort & {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
}

function resend(tenantId: string, config: Record<string, unknown>, secretEncrypted: string | null) {
  return new IntegrationConnectionEntity({
    id: "conn-1",
    tenantId,
    workspaceId: "workspace-a",
    kind: "resend",
    authMethod: "api_key",
    status: "active",
    displayName: "Mail",
    config,
    secretEncrypted,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
}

const create = (tenantId: string, input: Record<string, unknown>) =>
  new CreateIntegrationConnectionUseCase(repository(), secrets, platformMail).execute(
    CreateIntegrationConnectionInputSchema.parse({
      workspaceId: "workspace-a",
      authMethod: "api_key",
      kind: "resend",
      ...input,
    }),
    context(tenantId)
  );

afterEach(() => vi.unstubAllGlobals());

describe("Corely's own email configuration", () => {
  it("is offered to the Corely tenant only, and only when it is configured", () => {
    expect(platformMail.availability("tenant-corely")).toEqual({
      available: true,
      fromAddress: "Corely <hello@corely.example>",
    });
    expect(platformMail.availability("tenant-other")).toEqual({
      available: false,
      fromAddress: null,
    });
    const unconfigured = new PlatformMailCredentialsService({
      ...env,
      RESEND_API_KEY: undefined,
    } as unknown as EnvService);
    expect(unconfigured.allows("tenant-corely")).toBe(false);
    const unnamed = new PlatformMailCredentialsService({
      ...env,
      CORELY_TENANT_ID: undefined,
    } as unknown as EnvService);
    expect(unnamed.allows("tenant-corely")).toBe(false);
  });

  it("lets only the Corely tenant save a key-less connection that uses it", async () => {
    const allowed = await create("tenant-corely", { config: platformConfig });
    expect(allowed.ok).toBe(true);

    const other = await create("tenant-other", { config: platformConfig });
    expect(other.ok).toBe(false);
    expect(!other.ok && other.error.message).toMatch(/Only the Corely tenant/);

    const withKey = await create("tenant-corely", { config: platformConfig, secret: "re_own" });
    expect(!withKey.ok && withKey.error.message).toMatch(/takes no API key/);

    const gmail = await create("tenant-corely", {
      kind: "google_gmail",
      authMethod: "oauth2",
      config: platformConfig,
    });
    expect(!gmail.ok && gmail.error.message).toMatch(/Only Resend connections/);
  });

  it("drops the tenant's own key when switching to Corely's configuration", async () => {
    const existing = resend("tenant-corely", { fromAddress: "sales@corely.example" }, "enc");
    const repo = repository(existing);
    const result = await new UpdateIntegrationConnectionUseCase(
      repo,
      secrets,
      platformMail
    ).execute(
      UpdateIntegrationConnectionInputSchema.parse({ id: "conn-1", config: platformConfig }),
      context("tenant-corely")
    );
    expect(result.ok).toBe(true);
    expect(existing.toObject().secretEncrypted).toBeNull();

    const foreign = resend("tenant-other", { fromAddress: "sales@other.example" }, "enc");
    const refused = await new UpdateIntegrationConnectionUseCase(
      repository(foreign),
      secrets,
      platformMail
    ).execute(
      UpdateIntegrationConnectionInputSchema.parse({ id: "conn-1", config: platformConfig }),
      context("tenant-other")
    );
    expect(refused.ok).toBe(false);
    expect(foreign.toObject().secretEncrypted).toBe("enc");
  });

  it("counts the connection as usable only for the Corely tenant", () => {
    const resolver = new IntegrationConnectionResolverService(repository(), secrets, platformMail);
    expect(resolver.hasUsableCredentials(resend("tenant-corely", platformConfig, null))).toBe(true);
    expect(resolver.hasUsableCredentials(resend("tenant-other", platformConfig, null))).toBe(false);
    expect(resolver.hasUsableCredentials(resend("tenant-other", {}, "enc"))).toBe(true);
    expect(resolver.hasUsableCredentials(resend("tenant-other", {}, null))).toBe(false);
  });

  it("sends with Corely's key for the Corely tenant and re-checks the tenant on every send", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "provider-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const service = (connection: IntegrationConnectionEntity) =>
      new IntegrationsEmailProviderService(
        {
          resolveById: vi.fn().mockResolvedValue({ connection, secret: null }),
          fingerprint: vi.fn(),
        } as unknown as IntegrationConnectionResolverService,
        new IntegrationProviderRegistryService(),
        platformMail,
        {} as MailOAuthTokenService
      );
    const message = {
      connectionId: "conn-1",
      to: ["customer@example.test"],
      subject: "Hello",
      text: "Synthetic",
      idempotencyKey: "crm-mail/key",
    };

    await service(resend("tenant-corely", platformConfig, null)).send({
      ...message,
      tenantId: "tenant-corely",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, init] = fetch.mock.calls[0];
    expect(init.headers).toMatchObject({ Authorization: "Bearer re_synthetic_platform" });
    expect(JSON.parse(init.body)).toMatchObject({
      from: "sales@corely.example",
      reply_to: "support@corely.example",
    });

    // A marked connection left in another tenant never reaches Corely's key.
    await expect(
      service(resend("tenant-other", platformConfig, null)).send({
        ...message,
        tenantId: "tenant-other",
      })
    ).rejects.toThrow(/Only the Corely tenant/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

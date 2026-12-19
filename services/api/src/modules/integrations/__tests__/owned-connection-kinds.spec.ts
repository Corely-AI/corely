import { describe, expect, it, vi } from "vitest";
import {
  CreateIntegrationConnectionInputSchema,
  UpdateIntegrationConnectionInputSchema,
} from "@corely/contracts";
import type { EnvService } from "@corely/config";
import type { UseCaseContext } from "@corely/kernel";
import { CreateIntegrationConnectionUseCase } from "../application/use-cases/create-integration-connection.usecase";
import { UpdateIntegrationConnectionUseCase } from "../application/use-cases/update-integration-connection.usecase";
import type { IntegrationConnectionRepositoryPort } from "../application/ports/integration-connection-repository.port";
import { IntegrationConnectionEntity } from "../domain/integration-connection.entity";
import { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";
import { PlatformMailCredentialsService } from "../infrastructure/providers/platform-mail-credentials.service";

// Clockify connections are written only by Time sources (permission + audit); the generic
// Integrations endpoints must not create or change them.
const ctx = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  userId: "user-a",
} as UseCaseContext;
const secrets = new IntegrationSecretsService({
  INTEGRATIONS_SECRET_KEY: "synthetic-integration-key",
} as unknown as EnvService);
const platformMail = new PlatformMailCredentialsService({
  EMAIL_PROVIDER: "resend",
} as unknown as EnvService);

function repository(existing: IntegrationConnectionEntity | null) {
  return {
    create: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    findById: vi.fn(async () => existing),
  } as unknown as IntegrationConnectionRepositoryPort & {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
}

const clockify = () =>
  new IntegrationConnectionEntity({
    id: "conn-1",
    tenantId: "tenant-a",
    workspaceId: "workspace-a",
    kind: "clockify",
    authMethod: "api_key",
    status: "active",
    displayName: "Synthetic",
    config: { clockifyWorkspaceId: "wks1", region: "global" },
    secretEncrypted: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as ConstructorParameters<typeof IntegrationConnectionEntity>[0]);

describe("generic Integrations writes for owned kinds", () => {
  it("rejects creating a Clockify connection", async () => {
    const repo = repository(null);
    const result = await new CreateIntegrationConnectionUseCase(
      repo,
      secrets,
      platformMail
    ).execute(
      CreateIntegrationConnectionInputSchema.parse({
        workspaceId: "workspace-a",
        kind: "clockify",
        authMethod: "api_key",
        config: {},
        secret: "synthetic-key-123",
      }),
      ctx
    );
    expect(result).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/owning app/) },
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("rejects updating a Clockify connection", async () => {
    const repo = repository(clockify());
    await expect(
      new UpdateIntegrationConnectionUseCase(repo, secrets, platformMail).execute(
        UpdateIntegrationConnectionInputSchema.parse({ id: "conn-1", secret: "other-key-456" }),
        ctx
      )
    ).resolves.toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/owning app/) },
    });
    expect(repo.update).not.toHaveBeenCalled();
  });
});

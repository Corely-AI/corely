import { vi } from "vitest";
import { createTestDb, stopSharedContainer } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { Test, type TestingModule } from "@nestjs/testing";
import { CrmModule } from "../crm.module";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { DomainExceptionFilter } from "../../../shared/filters/domain-exception.filter";
import { IdentityModule } from "../../identity/identity.module";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";

export async function createPipelineTestContext() {
  const db = await createTestDb();
  let compiled: TestingModule | undefined;
  try {
    const module = await Test.createTestingModule({ imports: [IdentityModule, CrmModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .overrideProvider(AI_TEXT_PORT)
      .useValue({ generateText: vi.fn() })
      .compile();
    compiled = module;
    const app = module.createNestApplication();
    app.useGlobalFilters(new DomainExceptionFilter());
    await app.init();
    return {
      db,
      module,
      app,
      async organization(label: string) {
        const owner = await module
          .get(SignUpUseCase)
          .execute(
            buildSignUpInput({ email: label + "@example.test", idempotencyKey: "signup-" + label })
          );
        const { userId, tenantId } = owner;
        await module
          .get(TenantEntitlementsService)
          .updateAppEnablement(tenantId, "crm", true, userId);
        const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
          tenantId,
          userId,
          name: label,
          kind: "COMPANY",
        });
        return {
          tenantId,
          membershipId: owner.membershipId,
          auth: { Authorization: "Bearer " + owner.accessToken, "X-Workspace-Id": workspace.id },
        };
      },
      async close() {
        try {
          await app.close();
        } finally {
          await db.down();
          await stopSharedContainer();
        }
      },
    };
  } catch (error) {
    await compiled?.close();
    await db.down();
    await stopSharedContainer();
    throw error;
  }
}
export type PipelineTestContext = Awaited<ReturnType<typeof createPipelineTestContext>>;

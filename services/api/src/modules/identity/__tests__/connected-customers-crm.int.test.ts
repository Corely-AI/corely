import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type PostgresTestDb, createTestDb, stopSharedContainer } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { CrmModule } from "../../crm/crm.module";
import { DisableAppUseCase } from "../../platform/application/use-cases/disable-app.usecase";
import { GetWorkspaceConfigUseCase } from "../../platform/application/use-cases/get-workspace-config.usecase";
import { DomainExceptionFilter } from "../../../shared/filters/domain-exception.filter";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../application/ports/role-permission-grant-repository.port";
import { TenantEntitlementsService } from "../../platform-entitlements";
import {
  APP_INVOICE_LAUNCH_ENABLED_TOKEN,
  APP_LAUNCH_ORIGINS_TOKEN,
} from "../../platform/application/ports/app-launch-origins.port";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { IdentityModule } from "../identity.module";
import { SignUpUseCase } from "../application/use-cases/sign-up.usecase";
import {
  PASSWORD_RESET_EMAIL_PORT,
  type PasswordResetEmailPort,
} from "../application/ports/password-reset-email.port";
import { buildSignUpInput } from "../testkit/builders/build-signup-input";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("Connected Customers and CRM integration (Postgres)", () => {
  let db: PostgresTestDb;
  let prisma: PrismaService;
  let useCase: SignUpUseCase;
  let module: TestingModule;
  let app: INestApplication;

  beforeAll(async () => {
    db = await createTestDb();
    prisma = db.client;

    module = await Test.createTestingModule({ imports: [IdentityModule, CrmModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PASSWORD_RESET_EMAIL_PORT)
      .useValue({ send: async () => {} } satisfies PasswordResetEmailPort)
      .overrideProvider(APP_LAUNCH_ORIGINS_TOKEN)
      .useValue({ legacy: "https://app.example.test" })
      .overrideProvider(APP_INVOICE_LAUNCH_ENABLED_TOKEN)
      .useValue(false)
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new DomainExceptionFilter());
    await app.init();
    useCase = module.get(SignUpUseCase);
  });

  beforeEach(async () => {
    await db.reset();
  });

  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.down();
    }
    await stopSharedContainer();
  });

  it("reconciles an older organization on direct CRM entry and preserves disable choices", async () => {
    const owner = await useCase.execute(
      buildSignUpInput({
        email: "legacy-connected@example.test",
        idempotencyKey: "legacy-connected-signup",
      })
    );
    const { tenantId, userId } = owner;
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId,
      userId,
      name: "Legacy studio",
      kind: "COMPANY",
    });
    const config = () =>
      module.get(GetWorkspaceConfigUseCase).execute({
        tenantId,
        userId,
        workspaceId: workspace.id,
        permissions: ["crm.deals.read", "crm.activities.read", "party.customers.read"],
        scope: "web",
        surfaceId: "crm",
        trustedSurfaceId: "crm",
        surfaceResolutionSource: "proxy-key",
        surfaceHeaderMismatch: false,
        route: "/workspaces/:id/config",
      });
    const crm = { tenantId_appId: { tenantId, appId: "crm" } };
    const customers = { tenantId_appId: { tenantId, appId: "parties" } };
    await prisma.tenantAppInstall.delete({ where: crm });
    await prisma.tenantAppInstall.update({ where: customers, data: { enabled: false } });
    expect((await config()).capabilities["crm.advanced"]).toBe(false);
    expect(await prisma.tenantAppInstall.findUnique({ where: crm })).toBeNull();
    expect((await prisma.tenantAppInstall.findUniqueOrThrow({ where: customers })).enabled).toBe(
      false
    );

    await prisma.tenantAppInstall.update({ where: customers, data: { enabled: true } });
    const settings = module.get(TenantEntitlementsService);
    await settings.updateAppEnablement(tenantId, "crm", false, userId);
    const disabled = await config();
    expect(disabled.capabilities["crm.advanced"]).toBe(false);
    expect(disabled.capabilities["party.customers"]).toBe(true);
    expect(await prisma.tenantAppInstall.findUnique({ where: crm })).toBeNull();
    await settings.resetFeature(tenantId, "app.crm.enabled");

    for (const result of await Promise.all([config(), config(), config()])) {
      expect(result.capabilities["crm.advanced"]).toBe(true);
      expect(result.navigation.groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual(
        expect.arrayContaining([
          "crm-dashboard",
          "crm-deals",
          "crm-leads",
          "crm-activities",
          "clients",
        ])
      );
      expect(result.navigation.groups.map(({ id }) => id).sort()).toEqual(["crm", "parties"]);
      expect(
        result.navigation.groups.flatMap(({ items }) => items.map(({ id }) => id))
      ).not.toContain("suppliers");
    }
    expect(await prisma.tenantAppInstall.count({ where: { tenantId, appId: "crm" } })).toBe(1);
    expect(
      await prisma.tenantFeatureOverride.findFirst({
        where: { tenantId, featureKey: "app.crm.enabled" },
      })
    ).toBeNull();
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(0);
    expect(await prisma.sequenceEnrollment.count({ where: { tenantId } })).toBe(0);
    expect(await prisma.pipelineConfig.count({ where: { tenantId } })).toBe(0);
    const disable = module.get(DisableAppUseCase);
    await expect(
      disable.execute({ tenantId, actorUserId: userId, appId: "parties", force: true })
    ).rejects.toThrow("depend");
    await disable.execute({ tenantId, actorUserId: userId, appId: "crm" });
    expect((await config()).capabilities["crm.advanced"]).toBe(false);
    expect((await prisma.tenantAppInstall.findUniqueOrThrow({ where: crm })).enabled).toBe(false);
  });

  it("shares customer IDs across guarded sales operations and replays concurrent creates", async () => {
    const owner = await useCase.execute(
      buildSignUpInput({
        email: "connected-owner@example.test",
        idempotencyKey: "connected-owner-signup",
      })
    );
    const { tenantId, userId } = owner;
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId,
      userId,
      name: "Sales studio",
      kind: "COMPANY",
    });
    const foreign = await useCase.execute(
      buildSignUpInput({
        email: "connected-foreign@example.test",
        idempotencyKey: "connected-foreign-signup",
      })
    );
    const foreignWorkspace = (
      await module.get(CreateWorkspaceUseCase).execute({
        tenantId: foreign.tenantId,
        userId: foreign.userId,
        name: "Other organization",
        kind: "COMPANY",
      })
    ).workspace;
    const api = request(app.getHttpServer());
    const authorized = {
      Authorization: `Bearer ${owner.accessToken}`,
      "X-Workspace-Id": workspace.id,
    };
    const createCustomer = () =>
      api
        .post("/customers")
        .set(authorized)
        .set("X-Idempotency-Key", "connecting-customer")
        .send({ displayName: "Sample studio", email: "studio@example.test", kind: "ORGANIZATION" })
        .expect(201);
    const [created, replayed] = await Promise.all([createCustomer(), createCustomer()]);
    const partyId = String(created.body.id);
    expect(replayed.body.id).toBe(partyId);
    expect(await prisma.party.count({ where: { tenantId } })).toBe(1);
    const directory = await api
      .get("/customers?q=sample&kind=ORGANIZATION&sort=name")
      .set(authorized)
      .expect(200);
    expect(directory.body.items.map((row: { id: string }) => row.id)).toEqual([partyId]);

    const createDeal = () =>
      api
        .post("/crm/deals")
        .set(authorized)
        .set("X-Idempotency-Key", "connecting-deal")
        .send({ title: "Website project", partyId })
        .expect(201);
    const [deal, duplicate] = await Promise.all([createDeal(), createDeal()]);
    const dealId = String(deal.body.id);
    expect(deal.body.partyId).toBe(partyId);
    expect(duplicate.body.id).toBe(dealId);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(1);
    await api
      .post(`/crm/deals/${dealId}/move-stage`)
      .set(authorized)
      .send({ newStageId: "bad-stage" })
      .expect(400);
    const staged = await api
      .post(`/crm/deals/${dealId}/move-stage`)
      .set(authorized)
      .send({ newStageId: "qualified" })
      .expect(201);
    expect(staged.body.stageId).toBe("qualified");
    const activity = await api
      .post("/crm/activities")
      .set(authorized)
      .send({
        type: "TASK",
        subject: "Call about the project",
        partyId,
        dealId,
        dueAt: "2030-01-01T10:00:00.000Z",
      })
      .expect(201);
    const completed = await api
      .post(`/crm/activities/${activity.body.id}/complete`)
      .set(authorized)
      .send({})
      .expect(201);
    const completedAgain = await api
      .post(`/crm/activities/${activity.body.id}/complete`)
      .set(authorized)
      .send({})
      .expect(201);
    expect(completedAgain.body.completedAt).toBe(completed.body.completedAt);

    const lead = await api
      .post("/crm/leads")
      .set(authorized)
      .send({ source: "MANUAL", firstName: "Sample", email: "studio@example.test" })
      .expect(201);
    await api.post(`/crm/leads/${lead.body.lead.id}/convert`).set(authorized).send({}).expect(400);
    const linked = await api
      .post(`/crm/leads/${lead.body.lead.id}/convert`)
      .set(authorized)
      .send({ existingPartyId: partyId })
      .expect(201);
    expect(linked.body.deal.partyId).toBe(partyId);
    expect(await prisma.party.count({ where: { tenantId } })).toBe(1);

    const foreignAuth = {
      Authorization: `Bearer ${foreign.accessToken}`,
      "X-Workspace-Id": foreignWorkspace.id,
    };
    await api.get(`/customers/${partyId}`).set(foreignAuth).expect(404);
    await api.get(`/crm/deals/${dealId}`).set(foreignAuth).expect(404);
    await api
      .post("/crm/deals")
      .set(foreignAuth)
      .send({ title: "Foreign deal", partyId })
      .expect(404);
    await api
      .get(`/crm/deals/${dealId}`)
      .set({ ...authorized, "X-Workspace-Id": foreignWorkspace.id })
      .expect(403);

    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    const membership = await prisma.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    const grant = (key: string) => ({ key, effect: "ALLOW" as const });
    await grants.replaceAll(tenantId, membership.roleId, [grant("party.customers.read")]);
    await api.get(`/customers/${partyId}`).set(authorized).expect(200);
    await api.get(`/crm/deals?partyId=${partyId}`).set(authorized).expect(403);
    await api.get(`/crm/deals/${dealId}`).set(authorized).expect(403);
    await api.get("/crm/leads").set(authorized).expect(403);
    await api.get("/crm/deals/pipeline").set(authorized).expect(403);
    const stages = [
      { id: "discovery", name: "Discovery", orderIndex: 0, isClosedStage: false },
      { id: "review", name: "Internal review", orderIndex: 1, isClosedStage: false },
    ];
    const savedPipeline = await prisma.pipelineConfig.create({
      data: { tenantId, stagesJson: JSON.stringify(stages) },
    });
    await grants.replaceAll(tenantId, membership.roleId, [
      grant("party.customers.read"),
      grant("crm.deals.manage"),
    ]);
    const configuredPipeline = await api.get("/crm/deals/pipeline").set(authorized).expect(200);
    expect(configuredPipeline.body.stages.slice(0, 2)).toEqual(stages);
    expect(
      (await api.get("/crm/deals/pipeline").set(foreignAuth).expect(200)).body.stages[0].id
    ).toBe("lead");
    const customStageDeal = await api
      .post("/crm/deals")
      .set(authorized)
      .send({ title: "Customer review", partyId })
      .expect(201);
    expect(customStageDeal.body.stageId).toBe("discovery");
    const moved = await api
      .post(`/crm/deals/${customStageDeal.body.id}/move-stage`)
      .set(authorized)
      .send({ newStageId: "review" })
      .expect(201);
    expect(moved.body.stageId).toBe("review");
    expect(await prisma.pipelineConfig.findUnique({ where: { tenantId } })).toEqual(savedPipeline);
    await api.get("/customers/search?q=sample").set(authorized).expect(200);
    await api.post("/customers").set(authorized).send({ displayName: "Denied" }).expect(403);
    await grants.replaceAll(tenantId, membership.roleId, [
      grant("crm.deals.manage"),
      grant("crm.activities.manage"),
    ]);
    await api.patch(`/crm/deals/${dealId}`).set(authorized).send({ partyId }).expect(403);
    await api
      .patch(`/crm/deals/${dealId}`)
      .set(authorized)
      .send({ title: "Revised project" })
      .expect(200);

    await api
      .post("/crm/activities")
      .set(authorized)
      .send({ type: "TASK", subject: "Restricted link", partyId })
      .expect(403);
    await api
      .post("/crm/activities")
      .set(authorized)
      .send({ type: "TASK", subject: "Restricted link", dealId })
      .expect(403);
    await grants.replaceAll(tenantId, membership.roleId, [
      grant("party.customers.read"),
      grant("crm.deals.read"),
    ]);

    await module.get(TenantEntitlementsService).updateAppEnablement(tenantId, "crm", false, userId);
    await api.get("/crm/deals/pipeline").set(authorized).expect(403);
    await api.get(`/crm/deals/${dealId}`).set(authorized).expect(403);
    await api.get(`/customers/${partyId}`).set(authorized).expect(200);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(3);
  });
});

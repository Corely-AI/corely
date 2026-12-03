import { EnvService } from "@corely/config";
import { PrismaService } from "@corely/data";
import { createTestDb, type PostgresTestDb, stopSharedContainer } from "@corely/testkit";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DomainExceptionFilter } from "../../../shared/filters/domain-exception.filter";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CrmModule } from "../crm.module";
import { PrismaEnrollmentRepoAdapter } from "../infrastructure/prisma/prisma-enrollment-repo.adapter";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("CRM sequence execution access", () => {
  const internalPath = "/internal/crm/sequences";
  const serviceToken = "synthetic-crm-sequence-token";
  let db: PostgresTestDb;
  let prisma: PrismaService;
  let module: TestingModule;
  let app: INestApplication;

  beforeAll(async () => {
    db = await createTestDb();
    prisma = db.client;
    module = await Test.createTestingModule({ imports: [CrmModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(AI_TEXT_PORT)
      .useValue({
        generateText: async () => {
          throw new Error("AI is outside this test");
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new DomainExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  async function seedEnrollment(name: string) {
    const { tenantId, userId } = await module.get(SignUpUseCase).execute(
      buildSignUpInput({
        email: `${name}@example.test`,
        tenantName: name,
        idempotencyKey: name,
      })
    );
    await module.get(TenantEntitlementsService).updateAppEnablement(tenantId, "crm", true, userId);
    const party = await prisma.party.create({
      data: { tenantId, displayName: "Synthetic sequence contact" },
    });
    const sequence = await prisma.sequence.create({
      data: {
        tenantId,
        name: "Synthetic follow-up",
        steps: { create: { tenantId, stepOrder: 1, type: "TASK" } },
      },
      include: { steps: true },
    });
    const enrollment = await prisma.sequenceEnrollment.create({
      data: {
        tenantId,
        sequenceId: sequence.id,
        partyId: party.id,
        nextExecutionAt: new Date("2026-03-01T10:00:00.000Z"),
      },
    });
    return { tenantId, userId, enrollment, partyId: party.id, stepId: sequence.steps[0].id };
  }

  it("fails closed without configured or matching credentials", async () => {
    const token = vi.spyOn(module.get(EnvService), "WORKER_API_SERVICE_TOKEN", "get");
    try {
      token.mockReturnValue(undefined);
      const api = request(app.getHttpServer());
      await api.post(`${internalPath}/run`).set("x-tenant-id", "unused").send({}).expect(401);
      await api
        .post(`${internalPath}/execute-step`)
        .send({ tenantId: "unused", enrollmentId: "unused", stepId: "unused" })
        .expect(401);
      token.mockReturnValue(serviceToken);
      await api
        .post(`${internalPath}/run`)
        .set({ "x-tenant-id": "unused", "x-service-token": "wrong-token" })
        .send({})
        .expect(401);
    } finally {
      token.mockRestore();
    }
  });

  it("runs a due batch only for the authenticated tenant", async () => {
    const first = await seedEnrollment("sequence-scope-first");
    const second = await seedEnrollment("sequence-scope-second");
    const token = vi
      .spyOn(module.get(EnvService), "WORKER_API_SERVICE_TOKEN", "get")
      .mockReturnValue(serviceToken);
    try {
      const api = request(app.getHttpServer());
      const headers = { "x-tenant-id": first.tenantId, "x-service-token": serviceToken };
      await api
        .post(`${internalPath}/execute-step`)
        .set(headers)
        .send({ enrollmentId: second.enrollment.id, stepId: second.stepId })
        .expect(201, { status: "noop" });
      const result = await api
        .post(`${internalPath}/run`)
        .set(headers)
        .send({ limit: 10 })
        .expect(201);
      expect(result.body).toEqual({ processed: 1 });
      expect(await prisma.activity.count({ where: { tenantId: first.tenantId } })).toBe(1);
      expect(await prisma.activity.count({ where: { tenantId: second.tenantId } })).toBe(0);
      expect(
        await prisma.sequenceEnrollment.findUnique({ where: { id: second.enrollment.id } })
      ).toMatchObject({ status: "ACTIVE", nextExecutionAt: second.enrollment.nextExecutionAt });
    } finally {
      token.mockRestore();
    }
  });

  it("skips missing, cross-tenant, and canceled enrollment updates", async () => {
    const { tenantId, enrollment, partyId } = await seedEnrollment("sequence-status-scope");
    const deal = await prisma.deal.create({
      data: { tenantId, partyId, title: "Synthetic sequence deal", stageId: "new" },
    });
    await prisma.sequenceEnrollment.update({
      where: { id: enrollment.id },
      data: { dealId: deal.id },
    });
    const repo = new PrismaEnrollmentRepoAdapter(prisma);

    expect(await repo.updateStatus(tenantId, "missing", "COMPLETED", null, 1)).toBe(false);
    expect(await repo.updateStatus("other-tenant", enrollment.id, "COMPLETED", null, 1)).toBe(
      false
    );
    expect(
      await prisma.sequenceEnrollment.findUnique({ where: { id: enrollment.id } })
    ).toMatchObject({ status: "ACTIVE", nextExecutionAt: enrollment.nextExecutionAt });

    expect(await repo.cancelById("other-tenant", deal.id, enrollment.id)).toBe(false);
    expect(await repo.cancelById(tenantId, "other-deal", enrollment.id)).toBe(false);
    expect(await repo.cancelById(tenantId, deal.id, enrollment.id)).toBe(true);
    expect(await repo.updateStatus(tenantId, enrollment.id, "ACTIVE", new Date(), 2)).toBe(false);
    expect(
      await prisma.sequenceEnrollment.findUnique({ where: { id: enrollment.id } })
    ).toMatchObject({ status: "CANCELED", nextExecutionAt: null, currentStepOrder: 1 });
  });

  it("keeps due work pending during disablement and accepts an authorized queued payload after reactivation", async () => {
    const { tenantId, userId, enrollment, stepId } = await seedEnrollment(
      "sequence-disabled-tenant"
    );
    const auth = { "x-service-token": serviceToken };
    const entitlement = module.get(TenantEntitlementsService);
    await entitlement.updateAppEnablement(tenantId, "crm", false, userId);
    const token = vi
      .spyOn(module.get(EnvService), "WORKER_API_SERVICE_TOKEN", "get")
      .mockReturnValue(serviceToken);
    try {
      const api = request(app.getHttpServer());
      const payload = { tenantId, enrollmentId: enrollment.id, stepId };
      const execute = () => api.post(`${internalPath}/execute-step`).set(auth).send(payload);
      await api
        .post(`${internalPath}/execute-step`)
        .set({ ...auth, "x-tenant-id": "different-tenant" })
        .send(payload)
        .expect(401);
      await api
        .post(`${internalPath}/execute-step`)
        .set({ ...auth, "x-tenant-id": tenantId })
        .send(payload)
        .expect(201, { status: "noop" });
      await api
        .post(`${internalPath}/run`)
        .set({ ...auth, "x-tenant-id": tenantId })
        .send({})
        .expect(201, { processed: 0 });
      expect(await prisma.activity.count({ where: { tenantId } })).toBe(0);
      expect(
        await prisma.sequenceEnrollment.findUnique({ where: { id: enrollment.id } })
      ).toMatchObject({ status: "ACTIVE", nextExecutionAt: enrollment.nextExecutionAt });

      await entitlement.updateAppEnablement(tenantId, "crm", true, userId);
      await execute().expect(201, { status: "executed" });
      await execute().expect(201, { status: "noop" });
      expect(await prisma.activity.count({ where: { tenantId } })).toBe(1);
    } finally {
      token.mockRestore();
    }
  });
});

import { PrismaService } from "@corely/data";
import { createTestDb, type PostgresTestDb, stopSharedContainer } from "@corely/testkit";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { DomainExceptionFilter } from "../../../shared/filters/domain-exception.filter";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { CrmModule } from "../crm.module";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("Lead conversion company association", () => {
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
      .useValue({ generateText: vi.fn() })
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

  it("persists an authorized company separately from the contact and reuses both on retry", async () => {
    const signUp = module.get(SignUpUseCase);
    const { tenantId, userId, accessToken } = await signUp.execute(
      buildSignUpInput({
        email: "convert-owner@example.test",
        idempotencyKey: "conversion-owner",
      })
    );
    const foreign = await signUp.execute(
      buildSignUpInput({
        email: "convert-foreign@example.test",
        tenantName: "Foreign Sales",
        idempotencyKey: "conversion-foreign-owner",
      })
    );
    expect(foreign.tenantId).not.toBe(tenantId);
    await module.get(TenantEntitlementsService).updateAppEnablement(tenantId, "crm", true, userId);
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId,
      userId,
      name: "Synthetic conversion team",
      kind: "COMPANY",
    });
    const contact = await prisma.party.create({
      data: {
        tenantId,
        displayName: "Synthetic contact",
        roles: { create: { tenantId, role: "CONTACT" } },
      },
    });
    const company = await prisma.party.create({
      data: {
        tenantId,
        displayName: "Synthetic company",
        kind: "ORGANIZATION",
        roles: { create: { tenantId, role: "CONTACT" } },
      },
    });
    const foreignCompany = await prisma.party.create({
      data: {
        tenantId: foreign.tenantId,
        displayName: "Other company",
        kind: "ORGANIZATION",
        roles: { create: { tenantId: foreign.tenantId, role: "CONTACT" } },
      },
    });

    const api = request(app.getHttpServer());
    const headers = { Authorization: `Bearer ${accessToken}`, "X-Workspace-Id": workspace.id };
    const created = await api
      .post("/crm/leads")
      .set(headers)
      .send({ source: "MANUAL", firstName: "Sample Lead" })
      .expect(201);
    const convert = (existingCompanyId: string) =>
      api
        .post(`/crm/leads/${created.body.lead.id}/convert`)
        .set(headers)
        .send({ existingPartyId: contact.id, existingCompanyId });
    await convert(contact.id).expect(400);
    await convert(foreignCompany.id).expect(404);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(0);

    const [conversion, replay] = await Promise.all([
      convert(company.id).expect(201),
      convert(company.id).expect(201),
    ]);
    expect(conversion.body.company).toMatchObject({ id: company.id });
    expect(conversion.body.deal).toMatchObject({ partyId: contact.id, companyId: company.id });
    const dealId = conversion.body.deal.id;
    expect(replay.body.deal).toMatchObject({
      id: dealId,
      companyId: company.id,
    });
    const reloaded = await api.get(`/crm/deals/${dealId}`).set(headers).expect(200);
    expect(reloaded.body).toMatchObject({ id: dealId, partyId: contact.id, companyId: company.id });
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(1);
    expect(await prisma.party.count({ where: { tenantId } })).toBe(2);
    expect(
      await prisma.partyRole.findMany({ where: { tenantId, partyId: contact.id } })
    ).toMatchObject([{ role: "CONTACT" }]);
  });
});

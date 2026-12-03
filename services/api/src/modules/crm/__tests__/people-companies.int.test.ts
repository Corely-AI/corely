import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { CrmModule } from "../crm.module";
import { PrismaPartyRepoAdapter } from "../../party/infrastructure/prisma/prisma-party-repo.adapter";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { DomainExceptionFilter } from "../../../shared/filters/domain-exception.filter";
import { IdentityModule } from "../../identity/identity.module";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";

vi.setConfig({ hookTimeout: 120_000 });
describe("CRM People and Companies (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let app: INestApplication;
  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [IdentityModule, CrmModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .overrideProvider(AI_TEXT_PORT)
      .useValue({ generateText: vi.fn() })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new DomainExceptionFilter());
    await app.init();
  });
  beforeEach(async () => {
    await db.reset();
  });
  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });
  async function organization(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: `${label}@example.test`, idempotencyKey: label }));
    await module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId: owner.tenantId,
      userId: owner.userId,
      name: label,
      kind: "COMPANY",
    });
    return {
      owner,
      auth: { Authorization: `Bearer ${owner.accessToken}`, "X-Workspace-Id": workspace.id },
    };
  }
  it("reuses customer/supplier identities and account-backed companies through editing and restoration", async () => {
    const { owner, auth } = await organization("directory");
    const api = request(app.getHttpServer());
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({
        displayName: "Existing supplier customer",
        role: "SUPPLIER",
        email: "shared@example.test",
      })
      .expect(201);
    const personId = String(customer.body.id);
    const account = await api
      .post("/crm/accounts")
      .set(auth)
      .send({
        name: "Existing company",
        accountType: "CUSTOMER",
      })
      .expect(201);
    const companyId = String(account.body.account.partyId);
    expect(
      (await api.get("/crm/identities").set(auth).query({ kind: "INDIVIDUAL" }).expect(200)).body
        .items
    ).toMatchObject([{ id: personId, roles: expect.arrayContaining(["CUSTOMER", "SUPPLIER"]) }]);
    expect(
      (await api.get("/crm/identities").set(auth).query({ kind: "ORGANIZATION" }).expect(200)).body
        .items
    ).toMatchObject([{ id: companyId, displayName: "Existing company" }]);
    await api
      .patch(`/crm/identities/${personId}`)
      .set(auth)
      .send({ displayName: "Updated supplier customer", phone: "+491234567" })
      .expect(200);
    expect((await api.get(`/customers/${personId}`).set(auth).expect(200)).body.displayName).toBe(
      "Updated supplier customer"
    );
    const link = { companyId, idempotencyKey: "link-existing-company" };
    await api.put(`/crm/identities/${personId}/company`).set(auth).send(link).expect(200);
    await api.put(`/crm/identities/${personId}/company`).set(auth).send(link).expect(200);
    expect(await db.client.partyRelationship.count({ where: { tenantId: owner.tenantId } })).toBe(
      1
    );
    expect(
      (await api.get(`/crm/identities/${personId}/company`).set(auth).expect(200)).body.companies
    ).toMatchObject([{ id: companyId }]);
    const repo = module.get(PrismaPartyRepoAdapter);
    const stale = await repo.findCustomerById(owner.tenantId, personId);
    if (!stale) {
      throw new Error("Expected the shared customer");
    }
    const expected = stale.updatedAt;
    await api
      .put(`/crm/identities/${personId}/company`)
      .set(auth)
      .send({ companyId: null, idempotencyKey: "stale-company", expectedCompanyIds: [] })
      .expect(409);
    await api.post(`/crm/identities/${personId}/archive`).set(auth).expect(201);
    stale.updateCustomer({ displayName: "Stale profile edit" }, new Date(), () => "unused");
    await expect(
      repo.updateCustomer(owner.tenantId, stale, undefined, expected)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await api.get(`/crm/identities/${personId}`).set(auth).expect(200)).body).toMatchObject(
      { displayName: "Updated supplier customer", archivedAt: expect.any(String) }
    );
    expect(
      (await api.get("/crm/identities").set(auth).query({ kind: "INDIVIDUAL" }).expect(200)).body
        .items
    ).toHaveLength(0);
    expect(
      (
        await api
          .get("/crm/identities")
          .set(auth)
          .query({ kind: "INDIVIDUAL", includeArchived: true })
          .expect(200)
      ).body.items
    ).toMatchObject([{ id: personId }]);
    await api.post(`/crm/identities/${personId}/restore`).set(auth).expect(201);
    expect((await api.get(`/crm/identities/${personId}`).set(auth).expect(200)).body).toMatchObject(
      { archivedAt: null, roles: expect.arrayContaining(["CUSTOMER", "SUPPLIER"]) }
    );
    await api
      .put(`/crm/identities/${personId}/company`)
      .set(auth)
      .send({ companyId: null, idempotencyKey: "unlink-existing-company" })
      .expect(200);
    expect(await db.client.partyRelationship.count({ where: { tenantId: owner.tenantId } })).toBe(
      0
    );
    expect(await db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(2);
    expect(await db.client.crmAccountProfile.count({ where: { tenantId: owner.tenantId } })).toBe(
      1
    );
  });

  it("rejects foreign links, rolls back failures, and respects revoked editing permissions", async () => {
    const local = await organization("local");
    const other = await organization("other");
    const api = request(app.getHttpServer());
    const create = async (auth: Record<string, string>, name: string, kind: string) =>
      (await api.post("/crm/identities").set(auth).send({ displayName: name, kind }).expect(201))
        .body;
    const person = await create(local.auth, "Person", "INDIVIDUAL");
    const company = await create(local.auth, "Company", "ORGANIZATION");
    const foreign = await create(other.auth, "Foreign company", "ORGANIZATION");
    await api
      .get("/crm/identities")
      .set(local.auth)
      .query({ kind: "INDIVIDUAL", cursor: foreign.id })
      .expect(400);
    await api
      .get("/crm/identities")
      .set(local.auth)
      .query({ kind: "INDIVIDUAL", cursor: company.id })
      .expect(400);
    const put = (companyId: string | null, idempotencyKey: string) =>
      api
        .put(`/crm/identities/${person.id}/company`)
        .set(local.auth)
        .send({ companyId, idempotencyKey });
    await put(foreign.id, "foreign-company").expect(404);
    await put(person.id, "invalid-company").expect(404);
    const failure = vi
      .spyOn(module.get<OutboxPort>(OUTBOX_PORT), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic outbox failure"));
    try {
      await put(company.id, "retry-company").expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(
      await db.client.partyRelationship.count({ where: { tenantId: local.owner.tenantId } })
    ).toBe(0);
    await put(company.id, "retry-company").expect(200);
    expect(await db.client.partyRole.findMany({ where: { partyId: person.id } })).toMatchObject([
      { role: "CONTACT" },
    ]);
    await api.get(`/crm/identities/${person.id}`).set(other.auth).expect(404);
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: local.owner.membershipId },
    });
    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    await grants.replaceAll(local.owner.tenantId, membership.roleId, [
      { key: "crm.deals.read", effect: "ALLOW" },
      { key: "party.customers.read", effect: "ALLOW" },
    ]);
    await api.get(`/crm/identities/${person.id}`).set(local.auth).expect(200);
    await put(null, "denied-unlink").expect(403);
    await api
      .patch(`/crm/identities/${person.id}`)
      .set(local.auth)
      .send({ displayName: "Denied" })
      .expect(403);
    await api.post(`/crm/identities/${person.id}/archive`).set(local.auth).expect(403);
  });
});

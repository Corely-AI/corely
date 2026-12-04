import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { DataModule, PrismaService } from "@corely/data";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { CrmModule } from "../crm.module";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../party/public";
import { PrismaPartyRepoAdapter } from "../../party/infrastructure/prisma/prisma-party-repo.adapter";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
class Storage extends FakeObjectStoragePort {
  async getObject(input: { tenantId: string; objectKey: string; maxBytes?: number }) {
    const bytes = this.objects.get(input.objectKey)?.bytes;
    if (!bytes || bytes.length > (input.maxBytes ?? Infinity)) {
      throw new Error("Missing synthetic file");
    }
    return bytes;
  }
}
describe("CRM identity merge (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let app: INestApplication;
  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [CrmModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .overrideProvider(AI_TEXT_PORT)
      .useValue({ generateText: vi.fn() })
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(new Storage())
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });
  async function org(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: label + "@example.test", idempotencyKey: label }));
    await module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    const { workspace } = await module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: label, kind: "COMPANY" });
    return {
      ...owner,
      auth: { Authorization: "Bearer " + owner.accessToken, "X-Workspace-Id": workspace.id },
    };
  }
  async function identity(
    auth: Record<string, string>,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const response = await request(app.getHttpServer())
      .post("/crm/identities")
      .set(auth)
      .send({ displayName: name, ...extra })
      .expect(201);
    return String(response.body.id);
  }
  async function preview(auth: Record<string, string>, source: string, target: string) {
    const response = await request(app.getHttpServer())
      .get(`/crm/identities/${source}/merge-preview/${target}`)
      .set(auth)
      .expect(200);
    return {
      targetId: target,
      previewToken: String(response.body.token),
      choices: response.body.defaults as Record<string, "source" | "target">,
      confirmed: true,
      idempotencyKey: source,
    };
  }
  it("uses normalized evidence, excludes name-only and protected matches, and enforces merge permission and tenant scope", async () => {
    const owner = await org("merge-evidence"),
      foreign = await org("merge-foreign");
    const api = request(app.getHttpServer());
    const source = await identity(owner.auth, "Common Name", {
      email: "Buyer@Example.test",
      phone: "+49 170 1234567",
    });
    const match = await identity(owner.auth, "Different Name", {
      email: "buyer@example.test",
      phone: "0049 (170) 1234567",
    });
    await identity(owner.auth, "Common Name");
    const protectedId = await identity(owner.auth, "Private role", { email: "buyer@example.test" });
    await db.client.partyRole.create({
      data: { tenantId: owner.tenantId, partyId: protectedId, role: "EMPLOYEE" },
    });
    const foreignId = await identity(foreign.auth, "Foreign", { email: "buyer@example.test" });
    const results = await api
      .get(`/crm/identities/${source}/duplicates`)
      .set(owner.auth)
      .expect(200);
    expect(results.body.items).toEqual([
      {
        id: match,
        displayName: "Different Name",
        kind: "INDIVIDUAL",
        reasons: ["email", "phone"],
        score: 180,
      },
    ]);
    const company = await identity(owner.auth, "Company A", {
      kind: "ORGANIZATION",
      website: "https://www.example.test/about",
    });
    const domain = await identity(owner.auth, "Company B", {
      kind: "ORGANIZATION",
      website: "http://www.EXAMPLE.test:80/path#section",
    });
    expect(
      (
        await api.get(`/crm/identities/${company}/duplicates`).set(owner.auth).expect(200)
      ).body.items.map((row: { id: string }) => row.id)
    ).toEqual([domain]);
    await api
      .get(`/crm/identities/${source}/merge-preview/${protectedId}`)
      .set(owner.auth)
      .expect(403);
    await api
      .get(`/crm/identities/${source}/merge-preview/${foreignId}`)
      .set(owner.auth)
      .expect(404);
    await api.get(`/crm/identities/${source}/duplicates`).set(foreign.auth).expect(404);
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        membership.roleId,
        [
          "crm.deals.read",
          "crm.deals.manage",
          "party.customers.read",
          "party.customers.manage",
        ].map((key) => ({ key, effect: "ALLOW" }))
      );
    await api.get(`/crm/identities/${source}/duplicates`).set(owner.auth).expect(403);
    await api.post(`/crm/identities/${source}/merge`).set(owner.auth).send({}).expect(403);
  });
  it("retains cross-app reference IDs and snapshots, combines CRM history, and preserves private file authorization after a replayed merge", async () => {
    const owner = await org("merge-history"),
      foreign = await org("merge-history-foreign");
    const api = request(app.getHttpServer());
    const source = await identity(owner.auth, "Old Name", {
      email: "same@example.test",
      jobTitle: "Buyer",
    });
    const target = await identity(owner.auth, "Current Name", {
      email: "SAME@example.test",
      phone: "+49 170 1111111",
    });
    await db.client.partyRole.create({
      data: { tenantId: owner.tenantId, partyId: source, role: "SUPPLIER" },
    });
    const contacts = await db.client.contactPoint.findMany({
      where: { tenantId: owner.tenantId, partyId: source },
    });
    const invoice = await db.client.invoice.create({
      data: {
        tenantId: owner.tenantId,
        customerPartyId: source,
        currency: "EUR",
        billToName: "Original invoice name",
      },
    });
    const booking = await db.client.booking.create({
      data: {
        tenantId: owner.tenantId,
        bookedByPartyId: source,
        bookedByName: "Original guest",
        startAt: new Date("2026-01-02T10:00:00Z"),
        endAt: new Date("2026-01-02T11:00:00Z"),
      },
    });
    const deal = await api
      .post("/crm/deals")
      .set(owner.auth)
      .send({ title: "Existing deal", partyId: source })
      .expect(201);
    const note = await api
      .post("/crm/activities")
      .set(owner.auth)
      .send({ type: "NOTE", subject: "Historical context", partyId: source, dealId: deal.body.id })
      .expect(201);
    const noteId = String(note.body.id);
    await api
      .post(`/crm/notes/${noteId}/pin`)
      .set(owner.auth)
      .send({ pinned: true, idempotencyKey: "pin" })
      .expect(201);
    const attachment = await api
      .post(`/crm/notes/${noteId}/attachments`)
      .set(owner.auth)
      .send({
        fileName: "context.txt",
        contentType: "text/plain",
        base64: Buffer.from("Historical bytes").toString("base64"),
        idempotencyKey: "file",
      })
      .expect(201);
    const filePath = `/crm/notes/${noteId}/attachments/${attachment.body.attachments[0].id}`;
    const input = await preview(owner.auth, source, target);
    await api
      .post(`/crm/identities/${source}/merge`)
      .set(owner.auth)
      .send({ ...input, confirmed: false })
      .expect(400);
    const merge = () => api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(input);
    const [first, replay] = await Promise.all([merge().expect(201), merge().expect(201)]);
    expect(first.body).toEqual({ sourceId: source, targetId: target });
    expect(replay.body).toEqual(first.body);
    expect(await db.client.invoice.findUnique({ where: { id: invoice.id } })).toMatchObject({
      customerPartyId: source,
      billToName: "Original invoice name",
    });
    expect(await db.client.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
      bookedByPartyId: source,
      bookedByName: "Original guest",
    });
    expect(await db.client.deal.findUnique({ where: { id: deal.body.id } })).toMatchObject({
      partyId: source,
    });
    expect(
      await db.client.contactPoint.findMany({
        where: { tenantId: owner.tenantId, partyId: source },
      })
    ).toEqual(contacts);
    const parties = module.get<PartyQueryPort>(PARTY_QUERY_PORT);
    expect((await parties.getSalesIdentity(owner.tenantId, source))?.displayName).toBe("Old Name");
    expect(await parties.identityGroupIds(owner.tenantId, target)).toEqual([target, source]);
    expect((await parties.getSalesIdentity(owner.tenantId, target))?.roles).toContain("SUPPLIER");
    expect(
      (await api.get(`/crm/timeline/party/${target}`).set(owner.auth).expect(200)).body.items.map(
        (row: { id: string }) => row.id
      )
    ).toContain(noteId);
    expect(
      (
        await api.get("/crm/deals").set(owner.auth).query({ partyId: target }).expect(200)
      ).body.items.map((row: { id: string }) => row.id)
    ).toContain(deal.body.id);
    expect((await api.get(filePath).set(owner.auth).expect(200)).text).toBe("Historical bytes");
    await api.get(filePath).set(foreign.auth).expect(404);
    await api
      .patch(`/crm/identities/${source}`)
      .set(owner.auth)
      .send({ displayName: "Forbidden edit" })
      .expect(409);
    await api.post(`/crm/identities/${source}/restore`).set(owner.auth).send({}).expect(409);
    expect(
      await db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "party.identity.merged" },
      })
    ).toBe(1);
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "party.identity.merged" },
      })
    ).toBe(1);
    expect(
      await db.client.extKv.findFirst({
        where: {
          tenantId: owner.tenantId,
          moduleId: "party",
          scope: "identity-merges",
          key: source,
        },
      })
    ).not.toBeNull();
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        membership.roleId,
        ["crm.activities.read", "crm.deals.read"].map((key) => ({ key, effect: "ALLOW" }))
      );
    await api.get(filePath).set(owner.auth).expect(403);
    await merge().expect(403);
  });
  it("preserves and deduplicates company relationship references after an organization merge", async () => {
    const owner = await org("merge-company");
    const api = request(app.getHttpServer());
    const source = await identity(owner.auth, "Old Company", { kind: "ORGANIZATION" });
    const target = await identity(owner.auth, "Current Company", { kind: "ORGANIZATION" });
    const person = await identity(owner.auth, "Buyer");
    await api
      .put(`/crm/identities/${person}/company`)
      .set(owner.auth)
      .send({ companyId: source, idempotencyKey: "old-company" })
      .expect(200);
    const original = await db.client.partyRelationship.findFirstOrThrow({
      where: { tenantId: owner.tenantId, fromPartyId: person, toPartyId: source },
    });
    await api
      .post(`/crm/identities/${source}/merge`)
      .set(owner.auth)
      .send(await preview(owner.auth, source, target))
      .expect(201);
    expect(
      await db.client.partyRelationship.findUnique({ where: { id: original.id } })
    ).not.toBeNull();
    expect(
      (await api.get(`/crm/identities/${person}/company`).set(owner.auth).expect(200)).body
        .companies
    ).toEqual([{ id: target, displayName: "Current Company", archivedAt: null }]);
    expect(
      await db.client.partyRelationship.count({
        where: { tenantId: owner.tenantId, fromPartyId: person },
      })
    ).toBe(2);
  });
  it("serializes competing merges so only one survivor wins", async () => {
    const owner = await org("merge-competing");
    const api = request(app.getHttpServer());
    const source = await identity(owner.auth, "Competing Source");
    const a = await identity(owner.auth, "Target A");
    const b = await identity(owner.auth, "Target B");
    const first = await preview(owner.auth, source, a);
    const second = { ...(await preview(owner.auth, source, b)), idempotencyKey: "second" };
    const responses = await Promise.all([
      api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(first),
      api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(second),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(
      await db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "party.identity.merged" },
      })
    ).toBe(1);
    expect(
      await db.client.extKv.count({
        where: { tenantId: owner.tenantId, moduleId: "party", scope: "identity-merges" },
      })
    ).toBe(1);
  });
  it("rejects stale previews and tax conflicts and rolls all writes back when event delivery staging fails", async () => {
    const owner = await org("merge-rollback");
    const api = request(app.getHttpServer());
    const source = await identity(owner.auth, "Source", {
      email: "source@example.test",
      vatId: "DE111",
    });
    const target = await identity(owner.auth, "Target", {
      email: "target@example.test",
      vatId: "DE222",
    });
    const conflict = await preview(owner.auth, source, target);
    await api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(conflict).expect(400);
    await api
      .patch(`/crm/identities/${target}`)
      .set(owner.auth)
      .send({ vatId: "DE111" })
      .expect(200);
    const stale = await preview(owner.auth, source, target);
    const repo = module.get(PrismaPartyRepoAdapter);
    const before = await repo.findPartyById(owner.tenantId, target);
    await api
      .patch(`/crm/identities/${target}`)
      .set(owner.auth)
      .send({ displayName: "Updated target" })
      .expect(200);
    await api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(stale).expect(409);
    const input = await preview(owner.auth, source, target);
    const failure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic event failure"));
    try {
      await api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(input).expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(
      (await db.client.party.findUniqueOrThrow({ where: { id: source } })).mergedIntoPartyId
    ).toBeNull();
    expect(
      await db.client.contactPoint.count({ where: { tenantId: owner.tenantId, partyId: target } })
    ).toBe(1);
    expect(
      await db.client.extKv.count({
        where: { tenantId: owner.tenantId, moduleId: "party", scope: "identity-merges" },
      })
    ).toBe(0);
    await api.post(`/crm/identities/${source}/merge`).set(owner.auth).send(input).expect(201);
    before!.displayName = "Stale write";
    await expect(repo.updateCustomer(owner.tenantId, before!)).rejects.toThrow("Identity changed");
    const third = await identity(owner.auth, "Final");
    await api
      .post(`/crm/identities/${target}/merge`)
      .set(owner.auth)
      .send(await preview(owner.auth, target, third))
      .expect(201);
    expect(
      (await db.client.party.findUniqueOrThrow({ where: { id: source } })).mergedIntoPartyId
    ).toBe(third);
    await api
      .post(`/crm/identities/${source}/merge`)
      .set(owner.auth)
      .send({ ...input, idempotencyKey: "cycle" })
      .expect(409);
  });
});

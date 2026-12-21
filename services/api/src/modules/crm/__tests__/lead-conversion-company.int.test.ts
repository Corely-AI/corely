import { createHash } from "node:crypto";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { DataModule, PrismaService } from "@corely/data";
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

    const publicDeal = await api
      .post("/crm/deals")
      .set(headers)
      .send({ title: "Explicit company", partyId: contact.id, companyId: company.id })
      .expect(201);
    expect(publicDeal.body).toMatchObject({ partyId: contact.id, companyId: company.id });
    const savedPublicDeal = await api
      .get(`/crm/deals/${publicDeal.body.id}`)
      .set(headers)
      .expect(200);
    expect(savedPublicDeal.body.companyId).toBe(company.id);
    await api
      .post("/crm/deals")
      .set(headers)
      .send({ title: "Foreign company", partyId: contact.id, companyId: foreignCompany.id })
      .expect(404);
    await api
      .post("/crm/deals")
      .set(headers)
      .send({ title: "Contact is not a company", partyId: contact.id, companyId: contact.id })
      .expect(400);
    const fields = { title: "Training", personId: contact.id, companyId: company.id };
    const add = (body: object) => api.post("/crm/leads").set(headers).send(body);
    await add({ ...fields, personId: company.id }).expect(400);
    await add({ ...fields, companyId: foreignCompany.id }).expect(400);
    for (const createDeal of [true, false]) {
      const companyLead = (
        await add({ companyId: company.id, companyName: "Canal Books" }).expect(201)
      ).body.lead;
      const path =
        "/crm/leads/" +
        companyLead.id +
        (createDeal ? "/convert-with-deal" : "/convert-without-deal");
      await api.post(path).set(headers).send({ createNewContact: true }).expect(400);
      const result = (
        await api
          .post(path)
          .set(headers)
          .send({ existingCompanyId: company.id, createNewContact: false })
          .expect(201)
      ).body;
      expect(result.contact.id).toBe(company.id);
      expect(result.company.id).toBe(company.id);
      if (createDeal) expect(result.deal.partyId).toBe(company.id);
      else expect(result.deal).toBeNull();
    }
    const input = { ...fields, idempotencyKey: crypto.randomUUID() };
    const linked = (await add(input).expect(201)).body.lead;
    expect(linked).toMatchObject({ ...fields, status: "NEW", linkVersion: 0 });
    expect((await add(input).expect(201)).body.lead.id).toBe(linked.id);
    const update = (body: object) =>
      api.post(`/crm/leads/${linked.id}/links`).set(headers).send(body);
    const patch = {
      ...fields,
      title: "Training II",
      linkVersion: 0,
      idempotencyKey: crypto.randomUUID(),
    };
    await update(patch).expect(201);
    await update(patch).expect(201);
    await update({ ...patch, idempotencyKey: crypto.randomUUID() }).expect(409);
    const postConversion = () => api.post(`/crm/leads/${linked.id}/convert`).set(headers);
    await postConversion().send({ linkVersion: 0 }).expect(400);
    const sale = (await postConversion().send({ linkVersion: 1 }).expect(201)).body.deal;
    expect(sale).toMatchObject({
      title: "Training II",
      partyId: contact.id,
      companyId: company.id,
    });
    await update({ ...patch, linkVersion: 2, idempotencyKey: crypto.randomUUID() }).expect(409);
    for (const party of [contact, company]) {
      const history = (await api.get(`/crm/leads/history/${party.id}`).set(headers).expect(200))
        .body;
      expect(history.leads[0]).toMatchObject({ id: linked.id, status: "CONVERTED" });
      expect(history.deals[0].id).toBe(sale.id);
    }
  });

  it("accepts the shared Deal company field and retains it through versioned table edits", async () => {
    const signUp = module.get(SignUpUseCase);
    const owner = await signUp.execute(
      buildSignUpInput({
        email: "deal-company-wire@example.test",
        idempotencyKey: "deal-company-wire",
      })
    );
    const foreign = await signUp.execute(
      buildSignUpInput({
        email: "deal-company-wire-foreign@example.test",
        idempotencyKey: "deal-company-wire-foreign",
      })
    );
    await module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId: owner.tenantId,
      userId: owner.userId,
      name: "Wire company",
      kind: "COMPANY",
    });
    const person = await prisma.party.create({
      data: {
        tenantId: owner.tenantId,
        displayName: "Buyer",
        roles: { create: { tenantId: owner.tenantId, role: "CONTACT" } },
      },
    });
    const company = await prisma.party.create({
      data: {
        tenantId: owner.tenantId,
        displayName: "Company",
        kind: "ORGANIZATION",
        roles: { create: { tenantId: owner.tenantId, role: "CONTACT" } },
      },
    });
    const other = await prisma.party.create({
      data: {
        tenantId: foreign.tenantId,
        displayName: "Private company",
        kind: "ORGANIZATION",
        roles: { create: { tenantId: foreign.tenantId, role: "CONTACT" } },
      },
    });
    const api = request(app.getHttpServer()),
      auth = { Authorization: "Bearer " + owner.accessToken, "X-Workspace-Id": workspace.id };
    const payload = { title: "Linked deal", partyId: person.id };
    await api
      .post("/crm/deals")
      .set(auth)
      .send({ ...payload, companyId: person.id })
      .expect(400);
    await api
      .post("/crm/deals")
      .set(auth)
      .send({ ...payload, companyId: other.id })
      .expect(404);
    const created = await api
      .post("/crm/deals")
      .set(auth)
      .send({ ...payload, companyId: company.id })
      .expect(201);
    const deal = created.body as { id: string; companyId: string; version: number };
    expect(deal.companyId).toBe(company.id);
    const edited = await api
      .post("/crm/deals/" + deal.id + "/edit-cell")
      .set(auth)
      .send({
        field: "title",
        value: "Revised linked deal",
        expectedVersion: deal.version,
        idempotencyKey: "company-cell",
      })
      .expect(201);
    expect(edited.body).toMatchObject({
      companyId: company.id,
      title: "Revised linked deal",
      version: deal.version + 1,
    });
    expect(await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({
      partyId: person.id,
      companyId: company.id,
    });
  });
  it("converts without a deal atomically and preserves the default replay fingerprint", async () => {
    const owner = await module.get(SignUpUseCase).execute(
      buildSignUpInput({
        email: "optional-deal@example.test",
        idempotencyKey: "optional-deal-owner",
      })
    );
    const { tenantId, userId } = owner;
    await module.get(TenantEntitlementsService).updateAppEnablement(tenantId, "crm", true, userId);
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId,
      userId,
      name: "Optional deal team",
      kind: "COMPANY",
    });
    const auth = { Authorization: `Bearer ${owner.accessToken}`, "X-Workspace-Id": workspace.id };
    const api = request(app.getHttpServer());
    const company = await api
      .post("/crm/identities")
      .set(auth)
      .send({
        kind: "ORGANIZATION",
        displayName: "Canal Books",
      })
      .expect(201);
    const createLead = async (name: string) =>
      String(
        (
          await api
            .post("/crm/leads")
            .set(auth)
            .send({
              firstName: name,
              lastName: "Chen",
              companyName: "Canal Books",
            })
            .expect(201)
        ).body.lead.id
      );
    const leadId = await createLead("Mira");
    const payload = {
      createNewContact: true,
      existingCompanyId: company.body.id,
      createDeal: false,
    };
    await api.post(`/crm/leads/${leadId}/convert`).set(auth).send(payload).expect(400);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(0);
    const convert = () =>
      api.post(`/crm/leads/${leadId}/convert-without-deal`).set(auth).send(payload);
    const failure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic conversion outbox failure"));
    try {
      await convert().expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(await prisma.party.count({ where: { tenantId } })).toBe(1);
    expect(await prisma.lead.findUnique({ where: { id: leadId } })).toMatchObject({
      status: "NEW",
      convertedPartyId: null,
      convertedCompanyId: null,
    });
    const [converted, replay] = await Promise.all([convert().expect(201), convert().expect(201)]);
    expect(converted.body.deal).toBeNull();
    expect(replay.body).toEqual(converted.body);
    expect(converted.body.contact.id).not.toBe(company.body.id);
    expect(converted.body.contact.kind).toBe("INDIVIDUAL");
    expect(converted.body.contact.roles).toEqual(["CONTACT"]);
    expect(await prisma.party.count({ where: { tenantId } })).toBe(2);
    expect(await prisma.deal.count({ where: { tenantId } })).toBe(0);
    expect((await api.get(`/crm/leads/${leadId}`).set(auth).expect(200)).body).toMatchObject({
      status: "CONVERTED",
      convertedDealId: null,
      convertedPartyId: converted.body.contact.id,
      convertedCompanyId: company.body.id,
    });
    await api
      .post(`/crm/leads/${leadId}/convert`)
      .set(auth)
      .send({ ...payload, createDeal: true })
      .expect(409);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId, eventType: "crm.lead.identity.converted" },
      })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({ where: { tenantId, eventType: "crm.lead.converted" } })
    ).toBe(0);

    const legacyLead = await createLead("Legacy");
    const legacyInput = {
      existingPartyId: converted.body.contact.id,
      existingCompanyId: company.body.id,
    };
    const legacy = await api
      .post(`/crm/leads/${legacyLead}/convert`)
      .set(auth)
      .send(legacyInput)
      .expect(201);
    expect(legacy.body.deal).toMatchObject({
      partyId: converted.body.contact.id,
      companyId: company.body.id,
    });
    const key = JSON.stringify(["crm.lead.convert", tenantId, legacyLead]);
    const stored = await prisma.idempotencyKey.findFirstOrThrow({
      where: { key, actionKey: "usecase" },
    });
    expect(stored.requestHash).toBe(
      createHash("sha256")
        .update(JSON.stringify([converted.body.contact.id, company.body.id, false, null, null]))
        .digest("hex")
    );
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId, eventType: "crm.lead.converted" },
    });
    expect(JSON.parse(event.payloadJson)).toMatchObject({ dealId: legacy.body.deal.id });

    const modernLead = await createLead("Create contact");
    const modern = await api
      .post(`/crm/leads/${modernLead}/convert-with-deal`)
      .set(auth)
      .send({ createDeal: true, createNewContact: true, existingCompanyId: company.body.id })
      .expect(201);
    expect(modern.body.contact.id).not.toBe(company.body.id);
    expect(modern.body.contact.kind).toBe("INDIVIDUAL");
    expect(modern.body.deal).toMatchObject({
      partyId: modern.body.contact.id,
      companyId: company.body.id,
    });
  });
});

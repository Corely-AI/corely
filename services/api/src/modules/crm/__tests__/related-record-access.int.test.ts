import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { SummarizeCommunicationAiUseCase } from "../application/use-cases/ai/summarize-communication-ai.usecase";
import { TRANSACTIONAL_IDEMPOTENCY_PORT, type TransactionalIdempotencyPort } from "@corely/kernel";
import { CrmModule } from "../crm.module";
import { CreateActivityUseCase } from "../application/use-cases/create-activity/create-activity.usecase";
import { CreateEmailDraftTool } from "../copilot/tools/create-email-draft.tool";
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
describe("CRM related record access (PostgreSQL)", () => {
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
    const auth = { Authorization: `Bearer ${owner.accessToken}`, "X-Workspace-Id": workspace.id };
    const api = request(app.getHttpServer());
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Sample customer" })
      .expect(201);
    const deal = await api
      .post("/crm/deals")
      .set(auth)
      .send({ title: "Sample deal", partyId: customer.body.id })
      .expect(201);
    return { owner, auth, partyId: String(customer.body.id), dealId: String(deal.body.id) };
  }

  it("rejects foreign links and mismatched customers before storing communication records", async () => {
    const local = await organization("local");
    const foreign = await organization("foreign");
    const api = request(app.getHttpServer());
    const count = () => db.client.activity.count({ where: { tenantId: local.owner.tenantId } });
    for (const endpoint of ["/crm/communications/draft", "/crm/communications/log"]) {
      const status = endpoint.endsWith("draft") ? "DRAFT" : "LOGGED";
      const post = (links: { partyId?: string; dealId?: string }) =>
        api
          .post(endpoint)
          .set(local.auth)
          .send({
            channelKey: "email",
            direction: "OUTBOUND",
            status,
            subject: "Sample message",
            ...links,
          });
      await post({ dealId: foreign.dealId }).expect(404);
      await post({ partyId: foreign.partyId }).expect(404);
      await post({ partyId: foreign.partyId, dealId: local.dealId }).expect(404);
      expect(await count()).toBe(endpoint.endsWith("draft") ? 0 : 1);
      await post({ partyId: local.partyId, dealId: local.dealId }).expect(201);
    }
    await api
      .post(`/crm/deals/${foreign.dealId}/messages`)
      .set(local.auth)
      .send({ channelKey: "email", subject: "Invalid foreign link" })
      .expect(404);
    await api.get(`/crm/timeline/deal/${foreign.dealId}`).set(local.auth).expect(404);
    await api.get("/crm/activities").query({ dealId: foreign.dealId }).set(local.auth).expect(404);
    const summarize = module.get(SummarizeCommunicationAiUseCase);
    for (const dealId of [foreign.dealId, randomUUID()]) {
      const input = { body: "Synthetic body", dealId };
      const result = await summarize.execute(input, { tenantId: local.owner.tenantId });
      expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

      await api.post("/crm/comms/ai/summarize").set(local.auth).send(input).expect(404, {
        statusCode: 404,
        error: "NOT_FOUND",
        message: "Deal not found",
      });
    }
    const otherCustomer = await api
      .post("/customers")
      .set(local.auth)
      .send({ displayName: "Another customer" })
      .expect(201);
    await api
      .post("/crm/communications/draft")
      .set(local.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        partyId: otherCustomer.body.id,
        dealId: local.dealId,
      })
      .expect(400);
    expect(await count()).toBe(2);
  });

  it("reauthorizes existing sessions for related records and disabled CRM", async () => {
    const local = await organization("grants");
    const api = request(app.getHttpServer());
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: local.owner.membershipId },
    });
    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    const allow = (key: string) => ({ key, effect: "ALLOW" as const });
    await grants.replaceAll(local.owner.tenantId, membership.roleId, [allow("crm.deals.manage")]);
    await api
      .post(`/crm/deals/${local.dealId}/messages`)
      .set(local.auth)
      .send({ channelKey: "email", subject: "Log from a scoped deal role" })
      .expect(403);
    await api
      .post("/crm/activities")
      .set(local.auth)
      .send({ type: "NOTE", subject: "Restricted" })
      .expect(403);
    await grants.replaceAll(local.owner.tenantId, membership.roleId, [
      allow("crm.deals.manage"),
      allow("crm.deals.read"),
      allow("crm.activities.manage"),
    ]);
    await api
      .post(`/crm/deals/${local.dealId}/messages`)
      .set(local.auth)
      .send({ channelKey: "email", subject: "Log with explicit activity rights" })
      .expect(201);
    await grants.replaceAll(local.owner.tenantId, membership.roleId, [
      allow("crm.activities.manage"),
      allow("crm.activities.read"),
    ]);
    await api
      .post("/crm/communications/draft")
      .set(local.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        dealId: local.dealId,
      })
      .expect(403);
    await api
      .post("/crm/communications/log")
      .set(local.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        partyId: local.partyId,
      })
      .expect(403);
    await api
      .post("/crm/comms/ai/summarize")
      .set(local.auth)
      .send({ body: "Synthetic body", dealId: local.dealId })
      .expect(403);
    await api.get(`/crm/deals/${local.dealId}/ai/insights`).set(local.auth).expect(403);
    await api.get("/crm/activities").query({ dealId: local.dealId }).set(local.auth).expect(403);
    await api.get(`/crm/timeline/party/${local.partyId}`).set(local.auth).expect(403);
    await grants.replaceAll(local.owner.tenantId, membership.roleId, [
      allow("crm.activities.manage"),
      allow("crm.activities.read"),
      allow("crm.deals.read"),
      allow("party.customers.read"),
    ]);
    await api
      .post("/crm/communications/draft")
      .set(local.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        partyId: local.partyId,
        dealId: local.dealId,
      })
      .expect(201);
    const tool = new CreateEmailDraftTool(
      module.get(CreateActivityUseCase),
      module.get<TransactionalIdempotencyPort>(TRANSACTIONAL_IDEMPOTENCY_PORT)
    );
    const call = {
      tenantId: local.owner.tenantId,
      userId: local.owner.userId,
      runId: "draft-run",
      toolCallId: "draft-call",
      input: {
        dealId: local.dealId,
        partyId: local.partyId,
        subject: "Replay draft",
        body: "Synthetic body",
      },
    };
    expect(await tool.execute(call)).toEqual(await tool.execute(call));
    expect(
      await db.client.activity.count({
        where: { tenantId: local.owner.tenantId, subject: "Replay draft" },
      })
    ).toBe(1);
    await expect(
      tool.execute({ ...call, input: { ...call.input, body: "Different body" } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await api.get(`/crm/timeline/deal/${local.dealId}`).set(local.auth).expect(200);
    await module
      .get(TenantEntitlementsService)
      .updateAppEnablement(local.owner.tenantId, "crm", false, local.owner.userId);
    await api.get(`/crm/timeline/deal/${local.dealId}`).set(local.auth).expect(403);
    await api
      .post("/crm/communications/log")
      .set(local.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        dealId: local.dealId,
      })
      .expect(403);
  });
});

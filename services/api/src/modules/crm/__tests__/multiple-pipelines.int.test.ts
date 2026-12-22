import { createPipelineTestContext, type PipelineTestContext } from "./crm-pipeline-test-context";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { DEFAULT_DEAL_PIPELINE_ID } from "@corely/contracts";
import request from "supertest";
import { ProcessResendInboundEmailUseCase } from "../application/use-cases/process-resend-inbound-email/process-resend-inbound-email.usecase";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";

vi.setConfig({ hookTimeout: 120_000 });

const stages = [
  { id: "discovery", name: "Discovery", probability: 20 },
  { id: "review", name: "Review" },
  { id: "contract", name: "Contract" },
];
const retail = { name: "Retail", stages, idempotencyKey: "create-retail-pipeline" };

describe("Named CRM pipelines (PostgreSQL)", () => {
  let context: PipelineTestContext;
  let db: PipelineTestContext["db"];
  let module: PipelineTestContext["module"];
  let app: PipelineTestContext["app"];

  beforeAll(async () => {
    context = await createPipelineTestContext();
    ({ db, module, app } = context);
  });
  beforeEach(async () => {
    await db.reset();
  });
  afterAll(async () => {
    await context?.close();
  });
  const organization = (label: string) => context.organization(label);

  it.each([
    ["First call", "legacy-first-call"],
    ["Discovery", "legacy-discovery"],
  ])("keeps the saved legacy stage name %s", async (name, tenant) => {
    const { auth, tenantId } = await organization(tenant);
    await db.client.pipelineConfig.create({
      data: {
        tenantId,
        stagesJson: JSON.stringify([{ id: "lead", name, orderIndex: 0, isClosedStage: false }]),
      },
    });
    const response = await request(app.getHttpServer())
      .get("/crm/pipelines/default")
      .set(auth)
      .expect(200);
    expect(response.body.stages[0]).toMatchObject({ id: "lead", name });
    expect(response.body.usesDefaultStages).toBeUndefined();
  });

  it("isolates pipelines and grants administration separately from managing deals", async () => {
    const { auth, tenantId, membershipId } = await organization("retail");
    const foreign = await organization("other");
    const api = request(app.getHttpServer());
    const legacy = await api.get("/crm/deals/pipeline").set(auth).expect(200);
    expect(legacy.body.stages[0]).toMatchObject({ id: "lead", name: "Discovery" });
    expect(legacy.body.stages.map(({ id }: { id: string }) => id)).toEqual([
      "lead",
      "qualified",
      "proposal",
      "negotiation",
      "won",
      "lost",
    ]);

    const created = await api.post("/crm/pipelines").set(auth).send(retail).expect(201);
    const pipelineId = String(created.body.id);
    expect((await api.post("/crm/pipelines").set(auth).send(retail).expect(201)).body.id).toBe(
      pipelineId
    );
    await api
      .post("/crm/pipelines")
      .set(auth)
      .send({ ...retail, name: "Different" })
      .expect(409);
    expect((await api.get("/crm/pipelines").set(auth).expect(200)).body.items).toMatchObject([
      { id: DEFAULT_DEAL_PIPELINE_ID, version: 0, usesDefaultStages: true },
      { id: pipelineId, version: 1 },
    ]);
    await api.get(`/crm/pipelines/${pipelineId}`).set(foreign.auth).expect(404);
    await api
      .patch(`/crm/pipelines/${pipelineId}`)
      .set(foreign.auth)
      .send({ name: retail.name, stages, expectedVersion: 1 })
      .expect(404);

    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: membershipId },
    });
    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    await grants.replaceAll(tenantId, membership.roleId, [
      { key: "crm.deals.read", effect: "ALLOW" },
      { key: "crm.deals.manage", effect: "ALLOW" },
    ]);
    await api.get(`/crm/pipelines/${pipelineId}`).set(auth).expect(200);
    await api.post("/crm/pipelines").set(auth).send(retail).expect(403);
    await api
      .patch(`/crm/pipelines/${pipelineId}`)
      .set(auth)
      .send({ name: retail.name, stages, expectedVersion: 1 })
      .expect(403);
  });

  it("rolls back a reply receipt with its transition and retries the reply once", async () => {
    const { auth, tenantId } = await organization("reply-rollback");
    const api = request(app.getHttpServer());
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Reply customer" })
      .expect(201);
    const created = await api
      .post("/crm/deals")
      .set(auth)
      .send({ title: "Reply deal", partyId: customer.body.id })
      .expect(201);
    const dealId = String(created.body.id);
    const sequence = await db.client.sequence.create({
      data: { tenantId, name: "Synthetic sequence" },
    });
    const enrollment = await db.client.sequenceEnrollment.create({
      data: { tenantId, sequenceId: sequence.id, dealId, nextExecutionAt: new Date() },
    });
    const externalMessageId = "reply-fixture";
    const reply = () =>
      module.get(ProcessResendInboundEmailUseCase).execute(
        {
          tenantId,
          payload: {
            type: "email.received",
            data: {
              email_id: externalMessageId,
              to: ["replies+" + dealId + "@example.test"],
              subject: "Re: Welcome",
            },
          },
        },
        { tenantId }
      );
    const rejectEvent = vi
      .spyOn(module.get<OutboxPort>(OUTBOX_PORT), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic reply outbox failure"));
    try {
      await expect(reply()).rejects.toThrow("Synthetic reply outbox failure");
    } finally {
      rejectEvent.mockRestore();
    }
    const events = () =>
      db.client.communicationWebhookEvent.count({ where: { tenantId, externalMessageId } });
    const activities = () =>
      db.client.activity.count({ where: { tenantId, dealId, externalMessageId } });
    const stage = () => db.client.deal.findUniqueOrThrow({ where: { id: dealId } });
    const status = () =>
      db.client.sequenceEnrollment.findUniqueOrThrow({ where: { id: enrollment.id } });
    expect(await events()).toBe(0);
    expect(await activities()).toBe(0);
    expect(await stage()).toMatchObject({ stageId: "lead" });
    expect(await status()).toMatchObject({ status: "ACTIVE" });
    expect(await reply()).toMatchObject({ ok: true });
    expect(await reply()).toMatchObject({ ok: true });
    expect(await events()).toBe(1);
    expect(await activities()).toBe(1);
    expect(await stage()).toMatchObject({ stageId: "qualified", version: 1 });
    expect(await status()).toMatchObject({ status: "CANCELED" });
  });

  it("replays a keyed move after a later move without changing the current stage", async () => {
    const { auth, tenantId } = await organization("durable-replay");
    const api = request(app.getHttpServer());
    const pipeline = await api.post("/crm/pipelines").set(auth).send(retail).expect(201);
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Replay example" })
      .expect(201);
    const created = await api
      .post("/crm/deals")
      .set(auth)
      .send({ title: "Keyed move", partyId: customer.body.id, pipelineId: pipeline.body.id })
      .expect(201);
    const dealId = String(created.body.id);
    const move = (newStageId: string, key: string) =>
      api
        .post(`/crm/deals/${dealId}/move-stage`)
        .set(auth)
        .set("X-Idempotency-Key", key)
        .send({ newStageId });

    const first = await move("review", "command-a").expect(201);
    expect(first.body).toMatchObject({ stageId: "review", version: 1 });
    await move("contract", "command-b").expect(201);
    expect((await move("review", "command-a").expect(201)).body).toEqual(first.body);
    await move("discovery", "command-a").expect(409);
    const current = await api.get(`/crm/deals/${dealId}`).set(auth).expect(200);
    expect(current.body).toMatchObject({ stageId: "contract", version: 2 });
    expect(await db.client.dealStageTransition.count({ where: { tenantId, dealId } })).toBe(2);
    expect(await db.client.auditLog.count({ where: { tenantId, entityId: dealId } })).toBe(2);
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId, eventType: "crm.deal.stage.changed" },
      })
    ).toBe(2);
  });

  it("compares versions, replays a move and atomically relocates active deals on stage removal", async () => {
    const { auth, tenantId } = await organization("transition");
    const api = request(app.getHttpServer());
    const created = await api.post("/crm/pipelines").set(auth).send(retail).expect(201);
    const pipelineId = String(created.body.id);
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Sample retailer" })
      .expect(201);
    const partyId = String(customer.body.id);
    const createDeal = (title: string, selectedPipelineId?: string) =>
      api
        .post("/crm/deals")
        .set(auth)
        .send({ title, partyId, pipelineId: selectedPipelineId })
        .expect(201);
    const legacy = await createDeal("Default deal");
    const deal = await createDeal("Retail deal", pipelineId);
    const dealId = String(deal.body.id);
    expect(legacy.body).toMatchObject({
      pipelineId: DEFAULT_DEAL_PIPELINE_ID,
      stageId: "lead",
      version: 0,
    });
    expect(deal.body).toMatchObject({
      pipelineId,
      stageId: "discovery",
      probability: 20,
      version: 0,
    });
    expect(
      (await api.get("/crm/deals").query({ pipelineId }).set(auth).expect(200)).body.items
    ).toMatchObject([{ id: dealId }]);
    expect((await api.get("/crm/deals").set(auth).expect(200)).body.items).toHaveLength(2);

    const move = (newStageId: string, expectedVersion: number) =>
      api.post(`/crm/deals/${dealId}/move-stage`).set(auth).send({ newStageId, expectedVersion });
    await move("qualified", 0).expect(400);
    const competing = await Promise.all([move("review", 0), move("contract", 0)]);
    expect(competing.map((response) => response.status).sort()).toEqual([201, 409]);
    const currentStage = String(competing.find(({ status }) => status === 201)?.body.stageId);
    await move(currentStage, 0).expect(201);
    await move(currentStage, 0).set("X-Idempotency-Key", "different-command").expect(409);
    await move(currentStage, 5).expect(409);
    const records = () => db.client.dealStageTransition.count({ where: { tenantId, dealId } });
    const audit = () => db.client.auditLog.count({ where: { tenantId, entityId: dealId } });
    const outbox = (eventType: string) =>
      db.client.outboxEvent.count({ where: { tenantId, eventType } });
    expect(await records()).toBe(1);
    expect(await audit()).toBe(1);
    expect(await outbox("crm.deal.stage.changed")).toBe(1);

    const updatePipeline = (destinationStageId?: string) =>
      api
        .patch(`/crm/pipelines/${pipelineId}`)
        .set(auth)
        .send({
          name: retail.name,
          stages: stages.filter(({ id }) => id !== currentStage),
          expectedVersion: 1,
          destinationStageId,
        });
    await updatePipeline().expect(409);
    await updatePipeline("qualified").expect(409);
    const rejectEvent = vi
      .spyOn(module.get<OutboxPort>(OUTBOX_PORT), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic outbox failure"));
    try {
      await updatePipeline("discovery").expect(500);
    } finally {
      rejectEvent.mockRestore();
    }
    expect(await records()).toBe(1);
    expect(await audit()).toBe(1);
    expect(await outbox("crm.deal.stage.changed")).toBe(1);
    expect((await api.get(`/crm/deals/${dealId}`).set(auth).expect(200)).body).toMatchObject({
      stageId: currentStage,
      version: 1,
    });
    expect((await api.get(`/crm/pipelines/${pipelineId}`).set(auth).expect(200)).body.version).toBe(
      1
    );

    await db.client.deal.createMany({
      data: Array.from({ length: 1000 }, (_, index) => ({
        tenantId,
        partyId,
        pipelineId,
        stageId: currentStage,
        title: `Batch deal ${index}`,
        boardPosition: index + 10,
      })),
    });
    await updatePipeline("discovery").expect(409);
    await db.client.deal.deleteMany({ where: { tenantId, title: "Batch deal 0" } });
    const started = performance.now();
    const updated = await updatePipeline("discovery").expect(200);
    if (process.env.CRM_RETIREMENT_BENCHMARK) {
      console.info(`Retired 1,000 deals in ${Math.round(performance.now() - started)} ms`);
    }
    expect(updated.body.stages).toContainEqual(
      expect.objectContaining({ id: currentStage, isRetired: true })
    );
    await updatePipeline("discovery").expect(409);
    expect((await api.get(`/crm/deals/${dealId}`).set(auth).expect(200)).body).toMatchObject({
      stageId: "discovery",
      version: 2,
    });
    await move("discovery", 1).expect(409);
    expect(
      await db.client.deal.count({ where: { tenantId, pipelineId, stageId: "discovery" } })
    ).toBe(1000);
    expect(
      await db.client.deal.findFirst({
        where: { tenantId, pipelineId, stageId: "discovery", title: "Batch deal 10" },
      })
    ).toMatchObject({ boardPosition: 0 });
    await move(currentStage, 2).expect(400);
    await api
      .post(`/crm/deals/${dealId}/mark-won`)
      .set(auth)
      .send({ expectedVersion: 1 })
      .expect(409);
    const close = () =>
      api.post(`/crm/deals/${dealId}/mark-won`).set(auth).send({ expectedVersion: 2 }).expect(201);
    expect((await close()).body).toMatchObject({ status: "WON", stageId: "won", version: 3 });
    await close();
    expect(await records()).toBe(3);
    expect(await audit()).toBe(3);
    expect(await outbox("crm.deal.stage.changed")).toBe(1001);
    expect(await outbox("crm.deal.won")).toBe(1);
  });

  it("pages durable order and calculates exact totals separately for each currency", async () => {
    const { auth, tenantId } = await organization("board");
    const api = request(app.getHttpServer());
    const customer = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Board customer" })
      .expect(201);
    const partyId = String(customer.body.id);
    await db.client.deal.createMany({
      data: Array.from({ length: 102 }, (_, index) => ({
        id: `board-${index.toString().padStart(3, "0")}`,
        tenantId,
        partyId,
        title: `Board deal ${index}`,
        stageId: "lead",
        pipelineId: "default",
        ownerUserId: "board-filter-owner",
        boardPosition: index,
        currency: index < 100 ? "EUR" : "USD",
        amountCents: 10000,
        probability: 25,
      })),
    });
    const first = await api
      .get("/crm/deals")
      .set(auth)
      .query({ pipelineId: "default", boardOrder: true, pageSize: 100 })
      .expect(200);
    expect(first.body.items).toHaveLength(100);
    const last = await api
      .get("/crm/deals")
      .set(auth)
      .query({
        pipelineId: "default",
        boardOrder: true,
        cursor: first.body.nextCursor,
        pageSize: 100,
      })
      .expect(200);
    expect(last.body.items.map((row: { id: string }) => row.id)).toEqual([
      "board-100",
      "board-101",
    ]);
    const totals = await api.get("/crm/deals/board-totals").set(auth).expect(200);
    expect(totals.body.stages).toEqual([
      {
        stageId: "lead",
        count: 102,
        currencies: [
          { currency: "EUR", amountCents: 1000000, weightedAmountCents: 250000 },
          { currency: "USD", amountCents: 20000, weightedAmountCents: 5000 },
        ],
      },
    ]);
    const filter = {
      q: "bOaRd DeAl",
      stageId: "lead",
      status: "OPEN",
      ownerUserId: "board-filter-owner",
    };
    const filteredTotals = () =>
      api.get("/crm/deals/board-totals").set(auth).query(filter).expect(200);
    expect((await filteredTotals()).body.stages).toEqual(totals.body.stages);
    expect(
      (
        await api
          .get("/crm/deals/board-totals")
          .set(auth)
          .query({ ...filter, q: "%" })
          .expect(200)
      ).body.stages
    ).toEqual([]);
    await api.get("/crm/deals/board-totals").set(auth).query({ status: "invalid" }).expect(400);
    const ownerTotals = (query = {}) =>
      api
        .get("/crm/deals/board-totals")
        .set(auth)
        .query({ ...query, groupBy: "owner" })
        .expect(200);
    const ownerSummary = {
      ownerUserId: "board-filter-owner",
      count: 102,
      currencies: totals.body.stages[0].currencies,
    };
    expect((await ownerTotals(filter)).body).toEqual({ filtered: true, owners: [ownerSummary] });
    await db.client.deal.update({
      where: { id: "board-101" },
      data: { ownerUserId: null },
    });
    const { owners } = (await ownerTotals()).body;
    expect(owners).toHaveLength(2);
    expect(owners).toEqual(
      expect.arrayContaining([
        {
          ...ownerSummary,
          count: 101,
          currencies: [
            { currency: "EUR", amountCents: 1000000, weightedAmountCents: 250000 },
            { currency: "USD", amountCents: 10000, weightedAmountCents: 2500 },
          ],
        },
        {
          ownerUserId: null,
          count: 1,
          currencies: [{ currency: "USD", amountCents: 10000, weightedAmountCents: 2500 }],
        },
      ])
    );
    expect((await ownerTotals(filter)).body.owners).toHaveLength(1);
    expect((await ownerTotals({ q: "%" })).body.owners).toEqual([]);
    await db.client.deal.update({
      where: { id: "board-101" },
      data: { ownerUserId: "board-filter-owner" },
    });
    const input = {
      stageId: "lead",
      beforeDealId: "board-000",
      expectedVersion: 0,
      idempotencyKey: "reorder-last",
    };
    const reorder = () =>
      api.post("/crm/deals/board-101/reorder").set(auth).send(input).expect(201);
    expect((await reorder()).body.version).toBe(1);
    expect((await reorder()).body.version).toBe(1);
    expect(await db.client.deal.findUnique({ where: { id: "board-100" } })).toMatchObject({
      boardPosition: 100,
    });
    await api
      .post("/crm/deals/board-101/reorder")
      .set(auth)
      .send({ ...input, idempotencyKey: "stale-request" })
      .expect(409);
    const reloaded = await api
      .get("/crm/deals")
      .set(auth)
      .query({ pipelineId: "default", boardOrder: true, pageSize: 2 })
      .expect(200);
    expect(reloaded.body.items.map((row: { id: string }) => row.id)).toEqual([
      "board-101",
      "board-000",
    ]);
    for (const placement of [
      { beforeDealId: "board-000" },
      { beforeDealId: null, afterDealId: "board-000" },
    ]) {
      await api
        .post("/crm/deals/board-101/reorder")
        .set(auth)
        .send({
          ...input,
          ...placement,
          stageId: "qualified",
          expectedVersion: 1,
          idempotencyKey: `invalid-destination-${placement.beforeDealId === null ? "after" : "before"}`,
        })
        .expect(400);
    }
    expect(await db.client.deal.findUnique({ where: { id: "board-101" } })).toMatchObject({
      stageId: "lead",
      version: 1,
      boardPosition: -1024,
    });
    expect(await db.client.dealStageTransition.count({ where: { tenantId } })).toBe(0);
    expect(
      await db.client.outboxEvent.count({ where: { tenantId, eventType: "crm.deal.reordered" } })
    ).toBe(1);

    const beforeBoundary = await api
      .get("/crm/deals")
      .set(auth)
      .query({ pipelineId: "default", boardOrder: true, pageSize: 98 })
      .expect(200);
    expect(beforeBoundary.body.items.at(-1).id).toBe("board-096");
    expect(beforeBoundary.body.nextCursor).toBe("board-096");

    // The target is the last card on the first page. Its successor isn't loaded.
    await api
      .post("/crm/deals/board-097/reorder")
      .set(auth)
      .send({ ...input, idempotencyKey: "move-down", beforeDealId: null, afterDealId: "board-098" })
      .expect(201);
    const boundary = await api
      .get("/crm/deals")
      .set(auth)
      .query({
        pipelineId: "default",
        boardOrder: true,
        cursor: beforeBoundary.body.nextCursor,
        pageSize: 3,
      })
      .expect(200);
    expect(boundary.body.items.map((row: { id: string }) => row.id)).toEqual([
      "board-098",
      "board-097",
      "board-099",
    ]);

    await db.client.deal.create({
      data: {
        id: "board-existing-qualified",
        tenantId,
        partyId,
        title: "Existing qualified",
        pipelineId: "default",
        stageId: "qualified",
        boardPosition: 1000000,
      },
    });
    await api
      .post("/crm/deals/board-011/move-stage")
      .set(auth)
      .send({ newStageId: "qualified", expectedVersion: 0 })
      .expect(201);
    const qualified = await api
      .get("/crm/deals")
      .set(auth)
      .query({ pipelineId: "default", stageId: "qualified", boardOrder: true })
      .expect(200);
    expect(qualified.body.items.map((row: { id: string }) => row.id)).toEqual([
      "board-existing-qualified",
      "board-011",
    ]);
    expect((await filteredTotals()).body.stages).toEqual([
      {
        stageId: "lead",
        count: 101,
        currencies: [
          { currency: "EUR", amountCents: 990000, weightedAmountCents: 247500 },
          { currency: "USD", amountCents: 20000, weightedAmountCents: 5000 },
        ],
      },
    ]);
  });
});

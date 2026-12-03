import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { DataModule, PrismaService } from "@corely/data";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { DealTableStateSchema } from "@corely/contracts";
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

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM table views and edits (PostgreSQL)", () => {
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
  async function organization(label: string) {
    const owner = await module.get(SignUpUseCase).execute(
      buildSignUpInput({
        email: `${label}@example.test`,
        idempotencyKey: label,
      })
    );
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
      ...owner,
      auth: { Authorization: `Bearer ${owner.accessToken}`, "X-Workspace-Id": workspace.id },
    };
  }
  it("isolates personal views, shares only with the tenant, and enforces the administration grant", async () => {
    const owner = await organization("views-owner");
    const foreign = await organization("views-foreign");
    const api = request(app.getHttpServer());
    const state = DealTableStateSchema.parse({
      columns: ["title", "amountCents"],
      sortBy: "title",
    });
    const input = {
      id: randomUUID(),
      name: "Open opportunities",
      visibility: "PERSONAL",
      state,
      expectedVersion: 0,
      idempotencyKey: "personal-view",
    };
    const saved = await api.post("/crm/deal-views").set(owner.auth).send(input).expect(201);
    expect(saved.body).toMatchObject({ version: 1, ownerUserId: owner.userId, state });
    expect((await api.get("/crm/deal-views").set(foreign.auth).expect(200)).body.items).toEqual([]);
    const shared = {
      ...input,
      id: randomUUID(),
      visibility: "SHARED",
      idempotencyKey: "shared-view",
    };
    await api.post("/crm/deal-views").set(owner.auth).send(shared).expect(201);
    await api.post("/crm/deal-views").set(owner.auth).send(shared).expect(201);
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    await grants.replaceAll(owner.tenantId, membership.roleId, [
      { key: "crm.deals.read", effect: "ALLOW" },
    ]);
    // Authorization runs before replay, including for a previously successful shared command.
    await api.post("/crm/deal-views").set(owner.auth).send(shared).expect(403);
    await api
      .delete(`/crm/deal-views/${shared.id}`)
      .set(owner.auth)
      .send({ visibility: "SHARED", expectedVersion: 1, idempotencyKey: "delete-shared" })
      .expect(403);
    const rows = (await api.get("/crm/deal-views").set(owner.auth).expect(200)).body.items;
    expect(rows).toHaveLength(2);
    const [first, second] = await Promise.all(
      ["a", "b"].map((suffix) =>
        api
          .post("/crm/deal-views")
          .set(owner.auth)
          .send({
            ...input,
            name: suffix,
            expectedVersion: 1,
            idempotencyKey: `personal-${suffix}`,
          })
      )
    );
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    await api
      .post("/crm/deal-views")
      .set(owner.auth)
      .send({
        ...input,
        id: randomUUID(),
        state: { ...state, columns: ["title", "privateEmail"] },
        idempotencyKey: "bad-column",
      })
      .expect(400);
    await api
      .post("/crm/deal-views")
      .set(owner.auth)
      .send({
        ...input,
        id: randomUUID(),
        state: { ...state, filters: { q: "x".repeat(201) } },
        idempotencyKey: "bad-filter",
      })
      .expect(400);
    // Another authenticated person in the same tenant sees the shared view but not personal views.
    const colleague = await organization("views-colleague");
    await db.client.membership.create({
      data: { tenantId: owner.tenantId, userId: colleague.userId, roleId: membership.roleId },
    });
    const colleagueHeaders = {
      Authorization: `Bearer ${colleague.accessToken}`,
      "X-Tenant-Id": owner.tenantId,
    };
    // Tenant switching requires an authenticated selected membership.
    const switched = await api
      .post("/auth/switch-tenant")
      .set(colleagueHeaders)
      .send({ tenantId: owner.tenantId });
    if (switched.status !== 201 && switched.status !== 200)
      throw new Error(`Tenant switch failed: ${switched.status}`);
    const sameTenant = { Authorization: `Bearer ${switched.body.accessToken}` };
    const visible = await api.get("/crm/deal-views").set(sameTenant).expect(200);
    expect(visible.body.items.map((row: { id: string }) => row.id)).toEqual([shared.id]);
  });
  it("sorts and filters all pages with scoped cursors and preserves stable field IDs", async () => {
    const owner = await organization("table-list");
    const foreign = await organization("table-other");
    const api = request(app.getHttpServer());
    const party = await api
      .post("/customers")
      .set(owner.auth)
      .send({ displayName: "Sample buyer" })
      .expect(201);
    for (const title of ["Alpine", "alpha", "Beta"]) {
      await api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title, partyId: party.body.id })
        .expect(201);
    }
    const query = { q: "al", sortBy: "title", sortDirection: "asc", pageSize: 1 };
    const first = await api.get("/crm/deals").set(owner.auth).query(query).expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.nextCursor).toBeTruthy();
    const next = await api
      .get("/crm/deals")
      .set(owner.auth)
      .query({ ...query, cursor: first.body.nextCursor })
      .expect(200);
    expect(next.body.items).toHaveLength(1);
    expect(next.body.items[0].id).not.toBe(first.body.items[0].id);
    expect(next.body.nextCursor).toBeNull();
    await api
      .get("/crm/deals")
      .set(foreign.auth)
      .query({ ...query, cursor: first.body.nextCursor })
      .expect(400);
    await api.get("/crm/deals").set(owner.auth).query({ sortBy: "tenantId" }).expect(400);
    const oldState = DealTableStateSchema.parse({
      columns: ["title", "stageId"],
      filters: { status: "OPEN" },
    });
    expect(oldState).toMatchObject({
      schemaVersion: 1,
      sortBy: "createdAt",
      columns: ["title", "stageId"],
    });
  });
  it("edits approved cells atomically with stale-write protection and retry", async () => {
    const owner = await organization("table-edits");
    const foreign = await organization("table-edits-other");
    const api = request(app.getHttpServer());
    const party = await api
      .post("/customers")
      .set(owner.auth)
      .send({ displayName: "Buyer" })
      .expect(201);
    const created = await api
      .post("/crm/deals")
      .set(owner.auth)
      .send({ title: "Initial deal", partyId: party.body.id })
      .expect(201);
    const id = String(created.body.id);
    const input = {
      field: "title",
      value: "Updated deal",
      expectedVersion: 0,
      idempotencyKey: "edit-title",
    };
    const edit = () => api.post(`/crm/deals/${id}/edit-cell`).set(owner.auth).send(input);
    const failure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic edit failure"));
    try {
      await edit().expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(await db.client.deal.findUnique({ where: { id } })).toMatchObject({
      title: "Initial deal",
      version: 0,
    });
    const [saved, replay] = await Promise.all([edit().expect(201), edit().expect(201)]);
    expect(saved.body).toMatchObject({ title: "Updated deal", version: 1 });
    expect(replay.body).toMatchObject(saved.body);
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.deal.updated" },
      })
    ).toBe(1);
    await api
      .post(`/crm/deals/${id}/edit-cell`)
      .set(owner.auth)
      .send({ ...input, value: "Stale", idempotencyKey: "stale" })
      .expect(409);
    await api
      .post(`/crm/deals/${id}/edit-cell`)
      .set(owner.auth)
      .send({ ...input, field: "status", value: "WON" })
      .expect(400);
    await api
      .post(`/crm/deals/${id}/edit-cell`)
      .set(owner.auth)
      .send({ ...input, field: "expectedCloseDate", value: "2026-02-30", expectedVersion: 1 })
      .expect(400);
    await api.post(`/crm/deals/${id}/edit-cell`).set(foreign.auth).send(input).expect(404);
    await api
      .post(`/crm/deals/${id}/edit-cell`)
      .set(owner.auth)
      .send({
        field: "expectedCloseDate",
        value: null,
        expectedVersion: 1,
        idempotencyKey: "clear-date",
      })
      .expect(201);
  });
});

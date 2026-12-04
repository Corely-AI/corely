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

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
class NoteStorage extends FakeObjectStoragePort {
  async getObject(input: { tenantId: string; objectKey: string; maxBytes?: number }) {
    const bytes = this.objects.get(input.objectKey)?.bytes;
    if (!bytes || (input.maxBytes !== undefined && bytes.length > input.maxBytes))
      throw new Error("Missing or oversized synthetic object");
    return bytes;
  }
}
describe("CRM notes and mixed timelines (PostgreSQL)", () => {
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
      .useValue(new NoteStorage())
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
    const auth = { Authorization: `Bearer ${owner.accessToken}`, "X-Workspace-Id": workspace.id };
    const api = request(app.getHttpServer());
    const party = await api
      .post("/customers")
      .set(auth)
      .send({ displayName: "Canal Books" })
      .expect(201);
    const deal = await api
      .post("/crm/deals")
      .set(auth)
      .send({ title: "Canal project", partyId: party.body.id })
      .expect(201);
    return { ...owner, auth, partyId: String(party.body.id), dealId: String(deal.body.id) };
  }
  async function restrict(tenantId: string, membershipId: string, keys: string[]) {
    const membership = await db.client.membership.findUniqueOrThrow({
      where: { id: membershipId },
    });
    await module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        tenantId,
        membership.roleId,
        keys.map((key) => ({ key, effect: "ALLOW" }))
      );
  }
  it("pages tied activities and stage transitions without repeats and protects linked Party timelines", async () => {
    const owner = await organization("timeline-pages");
    const api = request(app.getHttpServer());
    const ids: string[] = [];
    for (const [subject, links] of [
      ["Deal note", { dealId: owner.dealId }],
      ["Shared note", { dealId: owner.dealId, partyId: owner.partyId }],
      ["Party note", { partyId: owner.partyId }],
    ] as const) {
      const row = await api
        .post("/crm/activities")
        .set(owner.auth)
        .send({ type: "NOTE", subject, ...links, idempotencyKey: subject })
        .expect(201);
      const replay = await api
        .post("/crm/activities")
        .set(owner.auth)
        .send({ type: "NOTE", subject, ...links, idempotencyKey: subject })
        .expect(201);
      expect(replay.body.id).toBe(row.body.id);
      ids.push(String(row.body.id));
    }
    const timestamp = new Date("2026-01-02T12:00:00.000Z");
    await db.client.activity.updateMany({
      where: { tenantId: owner.tenantId },
      data: { activityDate: timestamp },
    });
    await db.client.dealStageTransition.createMany({
      data: ["qualified", "proposal"].map((stage) => ({
        tenantId: owner.tenantId,
        dealId: owner.dealId,
        fromStageId: "lead",
        toStageId: stage,
        transitionedAt: timestamp,
        transitionedByUserId: owner.userId,
      })),
    });
    const collected: { id: string; type: string }[] = [];
    let cursor: string | null = null;
    do {
      const page = await api
        .get(`/crm/timeline/deal/${owner.dealId}`)
        .set(owner.auth)
        .query({ pageSize: 2, ...(cursor ? { cursor } : {}) })
        .expect(200);
      collected.push(...page.body.items);
      cursor = page.body.nextCursor;
      expect(collected.length).toBeLessThan(12);
    } while (cursor);
    expect(new Set(collected.map((item) => item.type + item.id)).size).toBe(collected.length);
    expect(
      collected
        .filter(({ type }) => type === "ACTIVITY")
        .map(({ id }) => id)
        .sort()
    ).toEqual(ids.slice(0, 2).sort());
    expect(collected.filter(({ type }) => type === "STAGE_TRANSITION")).toHaveLength(
      await db.client.dealStageTransition.count({ where: { tenantId: owner.tenantId } })
    );
    const legacy = await api
      .get(`/crm/timeline/deal/${owner.dealId}`)
      .set(owner.auth)
      .query({ cursor: collected[0].id, pageSize: 2 })
      .expect(200);
    expect(legacy.body.items.map((row: { id: string }) => row.id)).not.toContain(collected[0].id);
    const party = await api.get(`/crm/timeline/party/${owner.partyId}`).set(owner.auth).expect(200);
    expect(
      party.body.items.filter((row: { type: string }) => row.type === "ACTIVITY")
    ).toHaveLength(3);
    await restrict(owner.tenantId, owner.membershipId, [
      "crm.activities.read",
      "party.customers.read",
    ]);
    const limited = await api
      .get(`/crm/timeline/party/${owner.partyId}`)
      .set(owner.auth)
      .expect(200);
    expect(limited.body.items.map((row: { id: string }) => row.id)).toEqual([ids[2]]);
    const listed = await api
      .get("/crm/activities")
      .set(owner.auth)
      .query({ pageSize: 1 })
      .expect(200);
    expect(listed.body.items.map((row: { id: string }) => row.id)).toEqual([ids[2]]);
    const next = await api
      .get("/crm/activities")
      .set(owner.auth)
      .query({ pageSize: 1, cursor: listed.body.nextCursor })
      .expect(200);
    expect(next.body.items).toEqual([]);
    await api.get(`/crm/timeline/deal/${owner.dealId}`).set(owner.auth).expect(403);
  });
  it("pins and uploads private note files atomically, rejects generic access and rechecks revoked rights", async () => {
    const owner = await organization("note-files");
    const foreign = await organization("note-files-other");
    const api = request(app.getHttpServer());
    const created = await api
      .post("/crm/activities")
      .set(owner.auth)
      .send({
        type: "NOTE",
        subject: "Project context",
        body: "A synthetic project note",
        dealId: owner.dealId,
        partyId: owner.partyId,
      })
      .expect(201);
    const id = String(created.body.id);
    const pin = { pinned: true, idempotencyKey: "pin-note" };
    await Promise.all(
      [1, 2].map(() => api.post(`/crm/notes/${id}/pin`).set(owner.auth).send(pin).expect(201))
    );
    const pinned = await api
      .get(`/crm/notes/pinned/deal/${owner.dealId}`)
      .set(owner.auth)
      .expect(200);
    expect(pinned.body.items).toMatchObject([{ id, metadata: { crmPinned: true } }]);
    const edited = await api
      .patch(`/crm/activities/${id}`)
      .set(owner.auth)
      .send({ metadata: { source: "manual" } })
      .expect(200);
    expect(edited.body.metadata).toMatchObject({ crmPinned: true, source: "manual" });
    const input = {
      fileName: "context.txt",
      contentType: "text/plain",
      base64: Buffer.from("Synthetic project context").toString("base64"),
      idempotencyKey: "attach-context",
    };
    const upload = () => api.post(`/crm/notes/${id}/attachments`).set(owner.auth).send(input);
    const failure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic attachment event failure"));
    try {
      await upload().expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(await db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    const [saved, replay] = await Promise.all([upload().expect(201), upload().expect(201)]);
    expect(replay.body.attachments).toEqual(saved.body.attachments);
    const documentId = String(saved.body.attachments[0].id);
    const detail = await api.get(`/crm/notes/${id}`).set(owner.auth).expect(200);
    expect(detail.body.attachments).toMatchObject([{ id: documentId, fileName: "context.txt" }]);
    expect(await db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    expect(
      await db.client.file.findFirst({ where: { tenantId: owner.tenantId, documentId } })
    ).toMatchObject({ isPublic: false });
    const path = `/crm/notes/${id}/attachments/${documentId}`;
    const downloaded = await api.get(path).set(owner.auth).expect(200);
    expect(downloaded.text).toBe("Synthetic project context");
    expect(downloaded.headers["cache-control"]).toContain("no-store");
    await api.get(path).set(foreign.auth).expect(404);
    await api.get(`/documents/${documentId}`).set(owner.auth).expect(404);
    await api
      .post(`/crm/notes/${id}/attachments`)
      .set(owner.auth)
      .send({ ...input, contentType: "application/pdf", idempotencyKey: "bad-file" })
      .expect(400);
    await api
      .post(`/crm/notes/${id}/attachments`)
      .set(owner.auth)
      .send({ ...input, fileName: "../context.txt", idempotencyKey: "bad-name" })
      .expect(400);
    await restrict(owner.tenantId, owner.membershipId, [
      "crm.activities.read",
      "crm.activities.manage",
      "crm.deals.read",
    ]);
    await api.get(path).set(owner.auth).expect(403);
    await upload().expect(403);
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.note.attachment-added" },
      })
    ).toBe(1);
    await restrict(owner.tenantId, owner.membershipId, [
      "crm.activities.read",
      "crm.activities.manage",
      "crm.deals.read",
      "party.customers.read",
    ]);
    const remove = () =>
      api.delete(path).set(owner.auth).send({ idempotencyKey: "remove-context" });
    const archiveFailure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic archive failure"));
    try {
      await remove().expect(500);
    } finally {
      archiveFailure.mockRestore();
    }
    await api.get(path).set(owner.auth).expect(200);
    expect(await db.client.document.findUnique({ where: { id: documentId } })).toMatchObject({
      archivedAt: null,
    });
    await Promise.all([remove().expect(200), remove().expect(200)]);
    await api.get(path).set(owner.auth).expect(404);
    const reopened = await api.get(`/crm/notes/${id}`).set(owner.auth).expect(200);
    expect(reopened.body.attachments).toEqual([]);
    expect(
      (await db.client.document.findUniqueOrThrow({ where: { id: documentId } })).archivedAt
    ).not.toBeNull();
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.note.attachment-removed" },
      })
    ).toBe(1);
  });
  it("completes follow-ups with a single transactional audit/event and rolls back failures", async () => {
    const owner = await organization("complete-followup");
    const api = request(app.getHttpServer());
    const created = await api
      .post("/crm/activities")
      .set(owner.auth)
      .send({ type: "TASK", subject: "Call buyer", dealId: owner.dealId })
      .expect(201);
    const id = String(created.body.id);
    const complete = () => api.post(`/crm/activities/${id}/complete`).set(owner.auth).send({});
    const failure = vi
      .spyOn(module.select(DataModule).get<OutboxPort>(OUTBOX_PORT, { strict: true }), "enqueue")
      .mockRejectedValueOnce(new Error("Synthetic completion failure"));
    try {
      await complete().expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(await db.client.activity.findUnique({ where: { id } })).toMatchObject({
      status: "OPEN",
    });
    const [first, second] = await Promise.all([complete().expect(201), complete().expect(201)]);
    expect(first.body).toMatchObject({ id, status: "COMPLETED" });
    expect(second.body).toEqual(first.body);
    expect(
      await db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "crm.activity.completed" },
      })
    ).toBe(1);
    expect(
      await db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.activity.completed" },
      })
    ).toBe(1);
  });
});

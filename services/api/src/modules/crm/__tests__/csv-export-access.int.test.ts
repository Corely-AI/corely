import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DealTableStateSchema } from "@corely/contracts";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { createExportTestContext, type ExportTestContext } from "./crm-export-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CSV export current authority and bounded results (PostgreSQL)", () => {
  let t: ExportTestContext;
  beforeAll(async () => {
    t = await createExportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function grants(owner: Awaited<ReturnType<ExportTestContext["org"]>>, keys: string[]) {
    const membership = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        membership.roleId,
        keys.map((key) => ({ key, effect: "ALLOW" }))
      );
  }
  it("denies missing export and field grants and rechecks revocation at execution and download", async () => {
    const owner = await t.org("export-grants");
    const query = {
      object: "DEALS" as const,
      fields: ["title" as const],
      source: { mode: "CURRENT" as const, state: DealTableStateSchema.parse({}) },
    };
    await grants(owner, ["crm.deals.read"]);
    await t.api
      .post("/crm/exports")
      .set(owner.auth)
      .send({ query, idempotencyKey: "denied" })
      .expect(403);
    await grants(owner, ["crm.deals.read", "crm.exports.manage"]);
    const metadata = (await t.api.get("/crm/exports/metadata/DEALS").set(owner.auth).expect(200))
      .body;
    expect(metadata.fields).toContain("title");
    expect(metadata.fields).not.toContain("partyId");
    expect(metadata.fields).not.toContain("companyId");
    await t.api
      .post("/crm/exports")
      .set(owner.auth)
      .send({ query: { ...query, fields: ["partyId"] }, idempotencyKey: "field-denied" })
      .expect(403);
    await t.api.get("/crm/exports/metadata/PEOPLE").set(owner.auth).expect(403);
    const job = await t.createExport(owner.auth, query);
    await grants(owner, ["crm.deals.read"]);
    await t.runExport(owner.tenantId, job.id);
    expect((await t.exportsRepo.get(owner.tenantId, owner.workspaceId, job.id))?.job).toMatchObject(
      { status: "BLOCKED", reason: "ACCESS" }
    );
    await grants(owner, ["crm.deals.read", "crm.exports.manage"]);
    await t.api
      .post("/crm/exports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ idempotencyKey: "resume" })
      .expect(201);
    await t.runExport(owner.tenantId, job.id);
    await t.db.client.user.update({ where: { id: owner.userId }, data: { status: "DISABLED" } });
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(403);
    await t.db.client.user.update({ where: { id: owner.userId }, data: { status: "ACTIVE" } });
    await t.module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", false, owner.userId);
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(403);
    await t.module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(200);
  });
  it("redacts revoked record access while retaining an owned removal action", async () => {
    const owner = await t.org("export-revoked-removal");
    const job = await t.createExport(owner.auth, {
      object: "PEOPLE",
      fields: ["displayName"],
      filter: { q: "Private search", includeArchived: false },
    });
    await t.runExport(owner.tenantId, job.id);
    await grants(owner, ["crm.deals.read", "crm.exports.manage"]);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "BLOCKED",
      reason: "ACCESS",
      query: null,
      rowCount: null,
      byteCount: null,
      canDownload: false,
    });
    const list = (await t.api.get("/crm/exports").set(owner.auth).expect(200)).body.items as {
      id: string;
      query: unknown;
    }[];
    expect(list.find((record) => record.id === job.id)?.query).toBeNull();
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(403);
    await t.api
      .post("/crm/exports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ idempotencyKey: "denied" })
      .expect(403);
    const removed = await t.api
      .post("/crm/exports/" + job.id + "/cancel")
      .set(owner.auth)
      .send({ idempotencyKey: "remove" })
      .expect(201);
    expect(removed.body).toMatchObject({ status: "CANCELED", query: null, canDownload: false });
  });
  it("isolates actor, workspace and tenant and rejects arbitrary fields and filters", async () => {
    const owner = await t.org("export-scope"),
      foreign = await t.org("export-foreign");
    const job = await t.createExport(owner.auth, {
      object: "PEOPLE",
      fields: ["displayName"],
      filter: { includeArchived: false },
    });
    await t.api
      .get("/crm/exports/" + job.id)
      .set(foreign.auth)
      .expect(404);
    const { workspace } = await t.module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: "Second", kind: "COMPANY" });
    await t.api
      .get("/crm/exports/" + job.id)
      .set({ ...owner.auth, "X-Workspace-Id": workspace.id })
      .expect(404);
    for (const query of [
      { object: "PEOPLE", fields: ["vatId"], filter: {} },
      { object: "PEOPLE", fields: ["email"], filter: { tenantId: foreign.tenantId } },
      { object: "PEOPLE", fields: ["email", "email"], filter: {} },
    ]) {
      await t.api
        .post("/crm/exports")
        .set(owner.auth)
        .send({ query, idempotencyKey: JSON.stringify(query) })
        .expect(400);
    }
    await t.exportRunner.run(foreign.tenantId, {
      workspaceId: owner.workspaceId,
      jobId: job.id,
      version: 1,
    });
    expect((await t.getExport(owner.auth, job.id)).status).toBe("QUEUED");
  });
  it("bounds keyset traversal at 1000 Leads and rejects overflow without writing an artifact", async () => {
    const owner = await t.org("export-bound");
    await t.db.client.lead.createMany({
      data: Array.from({ length: 1001 }, (_, index) => ({
        id: "export-lead-" + index,
        tenantId: owner.tenantId,
        source: "MANUAL",
        status: "NEW",
        companyName: "Lead " + index,
        createdAt: new Date("2026-01-01"),
        updatedAt: new Date("2026-01-01"),
      })),
    });
    const job = await t.createExport(owner.auth, {
      object: "LEADS",
      fields: ["recordId"],
      filter: {},
    });
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "BLOCKED",
      reason: "LIMIT",
    });
    expect(await t.db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    await t.db.client.lead.delete({ where: { id: "export-lead-1000" } });
    await t.api
      .post("/crm/exports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ idempotencyKey: "retry" })
      .expect(201);
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "COMPLETED",
      rowCount: 1000,
    });
    const file = await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(200);
    expect(new Set(file.text.trim().split("\r\n").slice(1)).size).toBe(1000);
  });
  it("preserves active jobs when recent history rolls over and enforces the active quota", async () => {
    const owner = await t.org("export-quota");
    const query = { object: "LEADS" as const, fields: ["recordId" as const], filter: {} };
    const active = await t.createExport(owner.auth, query, "active");
    for (let i = 0; i < 21; i++) {
      const job = await t.createExport(owner.auth, query, "history-" + i);
      await t.api
        .post("/crm/exports/" + job.id + "/cancel")
        .set(owner.auth)
        .send({ idempotencyKey: "cancel" })
        .expect(201);
    }
    const list = (await t.api.get("/crm/exports").set(owner.auth).expect(200)).body.items as {
      id: string;
    }[];
    expect(list.some((job) => job.id === active.id)).toBe(true);
    for (let i = 1; i < 20; i++) await t.createExport(owner.auth, query, "active-" + i);
    await t.api
      .post("/crm/exports")
      .set(owner.auth)
      .send({ query, idempotencyKey: "overflow" })
      .expect(400);
  });
});

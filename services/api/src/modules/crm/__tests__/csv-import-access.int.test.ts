import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AUDIT_PORT, UNIT_OF_WORK, type AuditPort, type UnitOfWorkPort } from "@corely/kernel";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import {
  CRM_IMPORT_REPOSITORY,
  type CrmImportRepository,
} from "../application/ports/crm-import-repository.port";
import { CrmImportService } from "../application/services/crm-import.service";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
const storedFor = (t: ImportTestContext, tenantId: string) =>
  [...t.storage.objects.keys()].filter((key) => key.includes("/" + tenantId + "/")).length;
const mapping = {
  fields: { displayName: 0, email: 1 },
  customFields: {},
  match: "NONE",
  duplicates: "CREATE",
  decimalFormat: "DOT",
  dateFormat: "ISO",
} as const;
describe("CSV current authority and retention (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("uses the CLI principal through the regular CRM guards and rejects a foreign workspace", async () => {
    const owner = await t.org("csv-cli-owner");
    const foreign = await t.org("csv-cli-foreign");
    const token = "C".repeat(43);
    const auth = {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const sessions = t.module.get(SsoSessionService);
    const authenticate = vi.spyOn(sessions, "authenticateCli").mockResolvedValue(owner.userId);
    const security = t.module.get(SsoHttpSecurity);
    const origin = vi.spyOn(security, "origin");
    try {
      const direct = await t.api.get("/crm/imports").set(auth);
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();
      origin.mockReturnValue("https://app.example.test");
      const job = await t.upload(auth, "displayName,email\nBuyer,buyer@example.test");
      expect((await t.job(owner.auth, job.id)).id).toBe(job.id);
      expect(authenticate).toHaveBeenCalledWith(token);
      expect(origin).toHaveBeenCalledWith(expect.anything(), true);
      await t.api
        .get("/crm/imports/" + job.id)
        .set({ ...auth, "X-Tenant-Id": foreign.tenantId, "X-Workspace-Id": foreign.workspaceId })
        .expect(403);
      await t.api
        .get("/crm/imports")
        .set({ ...auth, "X-Workspace-Id": "" })
        .expect(400);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
  it("blocks queued jobs after grant, account or app revocation and resumes without replaying completed work", async () => {
    const owner = await t.org("csv-revocation");
    const job = await t.upload(owner.auth, "Name,Email\nBuyer,buyer@example.test");
    const ready = await t.preview(owner, job.id, mapping);
    await t.api
      .post("/crm/imports/" + job.id + "/confirm")
      .set(owner.auth)
      .send({ confirmed: true, previewToken: ready.previewToken, idempotencyKey: "confirm" })
      .expect(201);
    const membership = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    const grants = t.module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    await grants.replaceAll(owner.tenantId, membership.roleId, [
      { key: "crm.deals.read", effect: "ALLOW" },
    ]);
    await t.drain(owner.tenantId, job.id);
    const repo = t.module.get<CrmImportRepository>(CRM_IMPORT_REPOSITORY);
    expect((await repo.get(owner.tenantId, owner.workspaceId, job.id))?.job.status).toBe("BLOCKED");
    await t.api
      .get("/crm/imports/" + job.id)
      .set(owner.auth)
      .expect(403);
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    await grants.replaceAll(owner.tenantId, membership.roleId, [{ key: "*", effect: "ALLOW" }]);
    await t.db.client.user.update({ where: { id: owner.userId }, data: { status: "DISABLED" } });
    await t.api
      .post("/crm/imports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ confirmed: true, idempotencyKey: "disabled" })
      .expect(403);
    await t.db.client.user.update({ where: { id: owner.userId }, data: { status: "ACTIVE" } });
    await t.module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", false, owner.userId);
    await t.api
      .post("/crm/imports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ confirmed: true, idempotencyKey: "app-disabled" })
      .expect(403);
    await t.module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    await t.api
      .post("/crm/imports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ confirmed: true, idempotencyKey: "resume" })
      .expect(201);
    await t.drain(owner.tenantId, job.id);
    expect((await t.job(owner.auth, job.id)).status).toBe("COMPLETED");
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(1);
  });
  it("keeps sources private to their workspace and scrubs expired data while preserving another job's objects", async () => {
    const owner = await t.org("csv-expiration"),
      foreign = await t.org("csv-expiration-foreign");
    const job = await t.upload(owner.auth, "Name,Email\nSecret,secret@example.test"),
      other = await t.upload(foreign.auth, "Name,Email\nOther,other@example.test");
    await t.preview(owner, job.id, mapping);
    const { workspace } = await t.module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: "Second", kind: "COMPANY" });
    await t.api
      .get("/crm/imports/" + job.id)
      .set({ ...owner.auth, "X-Workspace-Id": workspace.id })
      .expect(404);
    await t.api
      .get("/crm/imports/" + job.id)
      .set({ ...owner.auth, "X-Workspace-Id": foreign.workspaceId })
      .expect(403);
    const repo = t.module.get<CrmImportRepository>(CRM_IMPORT_REPOSITORY);
    const record = (await repo.get(owner.tenantId, owner.workspaceId, job.id))!;
    await t.api
      .get("/documents/" + record.sourceDocumentId)
      .set(owner.auth)
      .expect(404);
    await t.module.get<UnitOfWorkPort>(UNIT_OF_WORK).withinTransaction(async (tx) => {
      record.job.expiresAt = new Date(Date.now() - 1000).toISOString();
      await repo.save(owner.tenantId, record, tx);
    });
    const expired = await t.job(owner.auth, job.id);
    expect(expired).toMatchObject({ status: "EXPIRED", fileName: "", headers: [], mapping: null });
    await t.api
      .get("/crm/imports/" + job.id + "/rows")
      .set(owner.auth)
      .expect(409);
    await t.module.get(CrmImportService).expire(owner.tenantId, owner.workspaceId, job.id);
    expect(await repo.rows(owner.tenantId, owner.workspaceId, job.id, 1, 0, 50)).toEqual([]);
    expect(storedFor(t, owner.tenantId)).toBe(0);
    expect(storedFor(t, foreign.tenantId)).toBe(1);
    expect((await t.job(foreign.auth, other.id)).status).toBe("UPLOADED");
    expect(
      (await t.db.client.document.findUniqueOrThrow({ where: { id: record.sourceDocumentId! } }))
        .archivedAt
    ).not.toBeNull();
    await t.module.get(CrmImportService).expire(owner.tenantId, owner.workspaceId, job.id);
    expect(storedFor(t, owner.tenantId)).toBe(0);
    expect(storedFor(t, foreign.tenantId)).toBe(1);
  });
  it("keeps unfinished jobs visible and enforces the active limit after recent history rolls over", async () => {
    const owner = await t.org("csv-active-cap"),
      active: string[] = [];
    for (let index = 0; index < 4; index++) {
      active.push(
        (await t.upload(owner.auth, "Name\nActive " + index, "PEOPLE", "active-" + index)).id
      );
    }
    for (let index = 0; index < 21; index++) {
      const job = await t.upload(
        owner.auth,
        "Name\nFinished " + index,
        "PEOPLE",
        "history-" + index
      );
      await t.api
        .post("/crm/imports/" + job.id + "/cancel")
        .set(owner.auth)
        .send({ confirmed: true, idempotencyKey: "cancel" })
        .expect(201);
    }
    const listed = (await t.api.get("/crm/imports").set(owner.auth).expect(200)).body.items as {
      id: string;
    }[];
    expect(listed).toHaveLength(20);
    for (const id of active) {
      expect(listed.some((job) => job.id === id)).toBe(true);
    }
    await t.upload(owner.auth, "Name\nFifth", "PEOPLE", "fifth");
    await t.api
      .post("/crm/imports")
      .set(owner.auth)
      .send({
        destination: "PEOPLE",
        fileName: "source.csv",
        base64: Buffer.from("Name\nSixth").toString("base64"),
        idempotencyKey: "sixth",
      })
      .expect(400);
  });
  it("retains a cleanup reservation when source registration rolls back and purges the staged orphan", async () => {
    const owner = await t.org("csv-orphan");
    const failure = vi
      .spyOn(t.module.get<AuditPort>(AUDIT_PORT), "log")
      .mockRejectedValueOnce(new Error("Synthetic source registration failure"));
    try {
      await t.api
        .post("/crm/imports")
        .set(owner.auth)
        .send({
          destination: "PEOPLE",
          fileName: "source.csv",
          base64: Buffer.from("Name,Email\nOrphan,orphan@example.test").toString("base64"),
          idempotencyKey: "orphan",
        })
        .expect(500);
    } finally {
      failure.mockRestore();
    }
    const repo = t.module.get<CrmImportRepository>(CRM_IMPORT_REPOSITORY),
      id = (await repo.recentIds(owner.tenantId, owner.workspaceId, owner.userId))[0];
    const record = (await repo.get(owner.tenantId, owner.workspaceId, id))!;
    expect(record.job.status).toBe("UPLOADING");
    expect(record.sourceDocumentId).toBeNull();
    expect(storedFor(t, owner.tenantId)).toBe(1);
    expect(await t.db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    await t.module.get<UnitOfWorkPort>(UNIT_OF_WORK).withinTransaction(async (tx) => {
      record.job.expiresAt = new Date(Date.now() - 1000).toISOString();
      await repo.save(owner.tenantId, record, tx);
    });
    await t.module.get(CrmImportService).expire(owner.tenantId, owner.workspaceId, id);
    expect(storedFor(t, owner.tenantId)).toBe(0);
  });
});

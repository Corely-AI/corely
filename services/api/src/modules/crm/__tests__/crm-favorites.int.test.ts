import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  CrmFavoritesSchema,
  DealTableStateSchema,
  type CrmNavigationTarget,
} from "@corely/contracts";
import { AUDIT_PORT, type AuditPort } from "@corely/kernel";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM private favorite references (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function person(auth: Record<string, string>, displayName: string) {
    return (await t.api.post("/crm/identities").set(auth).send({ displayName }).expect(201))
      .body as { id: string };
  }
  async function mutate(
    auth: Record<string, string>,
    action: "add" | "remove",
    target: CrmNavigationTarget,
    key = randomUUID()
  ) {
    return CrmFavoritesSchema.parse(
      (
        await t.api
          .post("/crm/favorites/" + action)
          .set(auth)
          .send({ target, idempotencyKey: key })
          .expect(201)
      ).body
    );
  }
  async function list(auth: Record<string, string>) {
    return CrmFavoritesSchema.parse((await t.api.get("/crm/favorites").set(auth).expect(200)).body);
  }
  it("persists an idempotent ordered set and rejects stale or incomplete reorder commands", async () => {
    const owner = await t.org("crm-favorites-order");
    const a = await person(owner.auth, "First buyer"),
      b = await person(owner.auth, "Second buyer");
    const target = { type: "PEOPLE" as const, id: a.id };
    const [left, right] = await Promise.all([
      mutate(owner.auth, "add", target),
      mutate(owner.auth, "add", target),
    ]);
    expect(left.items).toHaveLength(1);
    expect(right.items).toHaveLength(1);
    const added = await mutate(owner.auth, "add", { type: "PEOPLE", id: b.id }, "add-second");
    expect(added.items).toHaveLength(2);
    expect(added.version).toBe(2);
    const command = {
      expectedVersion: added.version,
      keys: added.items.map((row) => row.key).reverse(),
      idempotencyKey: "reorder",
    };
    const reordered = CrmFavoritesSchema.parse(
      (await t.api.post("/crm/favorites/reorder").set(owner.auth).send(command).expect(201)).body
    );
    expect(reordered.items.map((row) => row.target)).toEqual([
      { type: "PEOPLE", id: b.id },
      target,
    ]);
    expect(reordered.version).toBe(3);
    await t.api.post("/crm/favorites/reorder").set(owner.auth).send(command).expect(201);
    await t.api
      .post("/crm/favorites/reorder")
      .set(owner.auth)
      .send({ ...command, idempotencyKey: "stale" })
      .expect(409);
    await t.api
      .post("/crm/favorites/reorder")
      .set(owner.auth)
      .send({
        ...command,
        expectedVersion: 3,
        keys: [added.items[0].key],
        idempotencyKey: "missing",
      })
      .expect(400);
    expect((await list(owner.auth)).version).toBe(3);
    const facts = await t.db.client.outboxEvent.findMany({
      where: { tenantId: owner.tenantId, eventType: "crm.favorite.added" },
    });
    expect(facts).toHaveLength(2);
    expect(JSON.stringify(facts.map((row) => row.payloadJson))).not.toContain("First buyer");
  });
  it("hydrates current titles and retains neutral removable entries after archive or read revocation", async () => {
    const owner = await t.org("crm-favorites-revocation");
    const row = await person(owner.auth, "Old private name"),
      target = { type: "PEOPLE" as const, id: row.id };
    await mutate(owner.auth, "add", target);
    await t.api
      .patch("/crm/identities/" + row.id)
      .set(owner.auth)
      .send({ displayName: "Current private name" })
      .expect(200);
    expect((await list(owner.auth)).items[0].record?.title).toBe("Current private name");
    await t.db.client.party.update({ where: { id: row.id }, data: { archivedAt: new Date() } });
    expect((await list(owner.auth)).items[0].record).toBeNull();
    await t.api.post("/crm/search/resolve").set(owner.auth).send({ target }).expect(404);
    await t.db.client.party.update({ where: { id: row.id }, data: { archivedAt: null } });
    const membership = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, membership.roleId, [{ key: "crm.deals.read", effect: "ALLOW" }]);
    expect((await list(owner.auth)).items[0].record).toBeNull();
    await t.api.post("/crm/search/resolve").set(owner.auth).send({ target }).expect(403);
    await t.api
      .post("/crm/favorites/add")
      .set(owner.auth)
      .send({ target, idempotencyKey: "denied" })
      .expect(403);
    expect((await mutate(owner.auth, "remove", target)).items).toEqual([]);
  });
  it("isolates user/workspace preference scopes and rejects foreign records and client-provided links", async () => {
    const owner = await t.org("crm-favorites-scope"),
      foreign = await t.org("crm-favorites-foreign");
    const row = await person(owner.auth, "Scoped buyer"),
      target = { type: "PEOPLE" as const, id: row.id };
    await mutate(owner.auth, "add", target);
    expect((await list(foreign.auth)).items).toEqual([]);
    await t.api
      .post("/crm/favorites/add")
      .set(foreign.auth)
      .send({ target, idempotencyKey: "foreign" })
      .expect(404);
    const { workspace } = await t.module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: "Second", kind: "COMPANY" });
    expect((await list({ ...owner.auth, "X-Workspace-Id": workspace.id })).items).toEqual([]);
    await t.api
      .get("/crm/favorites")
      .set({ ...owner.auth, "X-Workspace-Id": foreign.workspaceId })
      .expect(403);
    await t.api
      .post("/crm/favorites/add")
      .set(owner.auth)
      .send({
        target,
        idempotencyKey: "spoof",
        workspaceId: workspace.id,
        href: "javascript:alert(1)",
      })
      .expect(400);
    expect((await list(owner.auth)).items).toHaveLength(1);
  });
  it("resolves saved view filters and handles retired views and archived pipelines without stale labels", async () => {
    const owner = await t.org("crm-favorites-views");
    const pipeline = (
      await t.api
        .post("/crm/pipelines")
        .set(owner.auth)
        .send({
          name: "Harbor pipeline",
          stages: [{ id: "new", name: "New" }],
          idempotencyKey: "pipeline",
        })
        .expect(201)
    ).body as { id: string; version: number };
    const id = randomUUID(),
      state = DealTableStateSchema.parse({
        pipelineId: pipeline.id,
        filters: { q: "Buyer & partner", status: "OPEN" },
      });
    await t.api
      .post("/crm/deal-views")
      .set(owner.auth)
      .send({
        id,
        name: "Harbor view",
        visibility: "PERSONAL",
        state,
        expectedVersion: 0,
        idempotencyKey: "view",
      })
      .expect(201);
    await mutate(owner.auth, "add", { type: "PIPELINES", id: pipeline.id });
    await mutate(owner.auth, "add", { type: "DASHBOARD" });
    const added = await mutate(owner.auth, "add", {
      type: "DEAL_VIEWS",
      id,
      visibility: "PERSONAL",
    });
    const view = added.items.find((row) => row.target.type === "DEAL_VIEWS")!.record!;
    const url = new URL(view.href, "https://local.example.test");
    expect(url.searchParams.get("q")).toBe("Buyer & partner");
    expect(url.searchParams.get("savedView")).toBe("PERSONAL:" + id);
    await t.api
      .patch("/crm/pipelines/" + pipeline.id)
      .set(owner.auth)
      .send({
        name: "Harbor pipeline",
        stages: [{ id: "new", name: "New" }],
        expectedVersion: pipeline.version,
        isArchived: true,
      })
      .expect(200);
    const archived = await list(owner.auth);
    expect(archived.items.find((row) => row.target.type === "PIPELINES")?.record).toBeNull();
    expect(archived.items.find((row) => row.target.type === "DEAL_VIEWS")?.record).toBeNull();
    expect(archived.items.find((row) => row.target.type === "DASHBOARD")?.record?.href).toBe(
      "/crm"
    );
  });
  it("rolls back preference state when its audit fact fails and safely replays the same command", async () => {
    const owner = await t.org("crm-favorites-rollback");
    const row = await person(owner.auth, "Rollback buyer"),
      target = { type: "PEOPLE" as const, id: row.id };
    const failures = t.module.get<AuditPort>(AUDIT_PORT, { each: true }).map((audit) => {
      const log = audit.log.bind(audit);
      return vi.spyOn(audit, "log").mockImplementation(async (entry, tx) => {
        if (entry.action === "crm.favorite.added")
          throw new Error("Synthetic favorite audit outage");
        await log(entry, tx);
      });
    });
    try {
      await t.api
        .post("/crm/favorites/add")
        .set(owner.auth)
        .send({ target, idempotencyKey: "replay" })
        .expect(500);
    } finally {
      failures.forEach((failure) => failure.mockRestore());
    }
    expect(await list(owner.auth)).toMatchObject({ version: 0, items: [] });
    expect((await mutate(owner.auth, "add", target, "replay")).items).toHaveLength(1);
    expect((await mutate(owner.auth, "add", target, "replay")).items).toHaveLength(1);
  });
});

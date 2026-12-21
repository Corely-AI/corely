import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { TenantEntitlementsService } from "../../platform-entitlements";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM access surface (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function fixture(label: string) {
    const owner = await t.org(label);
    const partyId = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Access identity" })
        .expect(201)
    ).body.id as string;
    const dealId = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title: "Access deal", partyId })
        .expect(201)
    ).body.id as string;
    const response = await t.api
      .post("/crm/communications/draft")
      .set(owner.auth)
      .send({
        channelKey: "email",
        direction: "OUTBOUND",
        partyId,
        dealId,
        subject: "Access draft",
      })
      .expect(201);
    return { ...owner, partyId, dealId, communicationId: response.body.activity.id as string };
  }
  async function grants(owner: Awaited<ReturnType<typeof fixture>>, keys: string[]) {
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        member.roleId,
        keys.map((key) => ({ key, effect: "ALLOW" as const }))
      );
  }
  const reads = [
    "/crm/deals",
    "/crm/leads",
    "/crm/accounts",
    "/crm/identities?kind=INDIVIDUAL",
    "/crm/activities",
    "/crm/sequences",
    "/crm/channels",
    "/crm/pipelines",
    "/crm/deal-views",
    "/crm/imports",
    "/crm/exports",
    "/crm/favorites",
    "/crm/ai/settings",
  ];
  it("enforces current read/write grants and disabled-app state across the CRM surface", async () => {
    const owner = await fixture("surface-grants");
    for (const path of reads) {
      const result = await t.api.get(path).set(owner.auth);
      expect(result.status, path + ": " + JSON.stringify(result.body)).toBe(200);
    }
    await grants(owner, []);
    for (const path of reads) await t.api.get(path).set(owner.auth).expect(403);
    for (const path of [
      "/crm/deals",
      "/crm/leads",
      "/crm/accounts",
      "/crm/identities",
      "/crm/activities",
      "/crm/sequences",
      "/crm/pipelines",
      "/crm/deal-views",
      "/crm/imports",
      "/crm/exports",
      "/crm/activities/ai/extract",
      "/crm/communications/draft",
    ]) {
      await t.api.post(path).set(owner.auth).send({}).expect(403);
    }
    await grants(owner, ["crm.deals.read", "crm.activities.read", "party.customers.read"]);
    for (const path of [
      "/crm/deals",
      "/crm/leads",
      "/crm/accounts",
      "/crm/identities?kind=INDIVIDUAL",
      "/crm/activities",
      "/crm/sequences",
    ])
      await t.api.get(path).set(owner.auth).expect(200);
    await grants(owner, ["*"]);
    await t.module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", false, owner.userId);
    for (const path of reads) await t.api.get(path).set(owner.auth).expect(403);
  });
  it("requires identity access for linking and sales history but preserves standalone intake", async () => {
    const owner = await fixture("lead-link-access");
    await grants(owner, ["crm.deals.manage", "crm.deals.read"]);
    await t.api.post("/crm/leads").set(owner.auth).send({ title: "Standalone" }).expect(201);
    await t.api.post("/crm/leads").set(owner.auth).send({ personId: "hidden" }).expect(403);
    await t.api.post("/crm/leads/unknown/links").set(owner.auth).send({}).expect(403);
    await t.api.get("/crm/leads/history/hidden").set(owner.auth).expect(403);
  });
  it("continues after a full page of unassignable segments", async () => {
    const owner = await fixture("segment-pages");
    const scope = {
      tenantId: owner.tenantId,
      workspaceId: owner.workspaceId,
      createdByUserId: owner.userId,
    };
    await t.db.client.crmSegment.createMany({
      data: [
        ...Array.from({ length: 200 }, (_, i) => ({
          ...scope,
          name: "A" + String(i).padStart(3, "0"),
          filter: { tags: ["a", "b"] },
        })),
        { ...scope, name: "Coach", filter: { tags: ["coach"] } },
      ],
    });
    const page = (cursor?: string) =>
      t.api.get("/crm/segments/assignment-options").set(owner.auth).query({ cursor }).expect(200);
    expect((await page()).body).toEqual({ items: [], nextCursor: "A199" });
    expect((await page("A199")).body).toEqual({
      items: [{ id: expect.any(String), name: "Coach", tag: "coach" }],
      nextCursor: null,
    });
  });
  it("adds active people to single-tag segments without replacing tags or crossing tenants", async () => {
    const owner = await fixture("segment-add");
    const other = await fixture("segment-foreign");
    const person = async (auth: typeof owner.auth, kind = "INDIVIDUAL") =>
      (
        await t.api
          .post("/crm/identities")
          .set(auth)
          .send({ displayName: "Sam", kind, tags: ["original"] })
          .expect(201)
      ).body.id;
    const id = await person(owner.auth);
    const segment = async (name: string, tags: string[]) =>
      (
        await t.api
          .post("/crm/segments")
          .set(owner.auth)
          .send({ name, filter: { tags }, idempotencyKey: crypto.randomUUID() })
          .expect(201)
      ).body.id;
    const target = await segment("Coach", ["coach"]);
    const add = (personId: string, key = crypto.randomUUID(), segmentId = target) =>
      t.api
        .post("/crm/segments/" + segmentId + "/people")
        .set(owner.auth)
        .send({ personId, idempotencyKey: key });
    const key = crypto.randomUUID();
    await add(id, key).expect(201, { added: true });
    await add(id, key).expect(201, { added: true });
    await add(id).expect(201, { added: false });
    expect(
      (
        await t.api
          .get("/crm/identities/" + id)
          .set(owner.auth)
          .expect(200)
      ).body.tags
    ).toEqual(["original", "coach"]);
    expect(
      (
        await t.api
          .get("/crm/segments/" + target)
          .set(owner.auth)
          .expect(200)
      ).body.count
    ).toBe(1);
    await add(await person(other.auth)).expect(404);
    await add(await person(owner.auth, "ORGANIZATION")).expect(404);
    await add(id, crypto.randomUUID(), await segment("Other", ["a", "b"])).expect(409);
    await grants(owner, ["crm.deals.read", "crm.deals.manage", "party.customers.read"]);
    await add(id).expect(403);
  });
  it("requires canonical identity read access for account identity data", async () => {
    const owner = await fixture("account-identity-access"),
      foreign = await fixture("account-identity-foreign");
    const accountId = (
      await t.api
        .post("/crm/accounts")
        .set(owner.auth)
        .send({ name: "Canonical account", email: "private-account@example.test" })
        .expect(201)
    ).body.account.id as string;
    await grants(owner, ["crm.deals.read"]);
    for (const path of [
      "/crm/accounts",
      "/crm/accounts/" + accountId,
      "/crm/accounts/" + accountId + "/custom-attributes",
    ])
      await t.api.get(path).set(owner.auth).expect(403);
    await grants(owner, ["crm.deals.read", "party.customers.read"]);
    await t.api
      .get("/crm/accounts/" + accountId)
      .set(owner.auth)
      .expect(200);
    await t.api
      .get("/crm/accounts/" + accountId)
      .set(foreign.auth)
      .expect(404);
    await t.api
      .patch("/crm/accounts/" + accountId)
      .set(owner.auth)
      .send({ name: "Denied edit" })
      .expect(403);
  });
  it("rejects foreign workspace selectors and revoked membership on an existing token", async () => {
    const owner = await fixture("surface-membership"),
      foreign = await fixture("surface-membership-foreign");
    await t.api
      .get("/crm/deals")
      .set({ ...owner.auth, "X-Workspace-Id": foreign.workspaceId })
      .expect(403);
    await t.db.client.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: owner.userId } },
      data: { status: "DISABLED" },
    });
    for (const path of ["/crm/deals", "/crm/activities", "/crm/accounts", "/crm/ai/settings"])
      await t.api.get(path).set(owner.auth).expect(403);
  });
  it("rejects a deactivated account even while its access token and memberships remain", async () => {
    const owner = await fixture("surface-deactivated");
    await t.db.client.user.update({ where: { id: owner.userId }, data: { status: "INACTIVE" } });
    for (const path of ["/crm/deals", "/crm/activities", "/crm/accounts", "/crm/ai/settings"])
      await t.api.get(path).set(owner.auth).expect(403);
  });
  it("rechecks every related record before queueing a communication by ID", async () => {
    const owner = await fixture("queue-related"),
      foreign = await fixture("queue-foreign");
    const queue = (id = owner.communicationId, body: unknown = {}) =>
      t.api
        .post("/crm/communications/" + id + "/send")
        .set(owner.auth)
        .send(body);
    await grants(owner, ["crm.activities.manage"]);
    await queue().expect(403);
    await grants(owner, ["crm.activities.manage", "crm.deals.read"]);
    await queue().expect(403);
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: owner.communicationId } }))
        .communicationStatus
    ).toBe("DRAFT");
    await grants(owner, ["crm.activities.manage", "crm.deals.read", "party.customers.read"]);
    await queue(foreign.communicationId).expect(404);
    await queue(owner.communicationId, { communicationId: foreign.communicationId }).expect(201);
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: owner.communicationId } }))
        .communicationStatus
    ).toBe("QUEUED");
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: foreign.communicationId } }))
        .communicationStatus
    ).toBe("DRAFT");
  });
});

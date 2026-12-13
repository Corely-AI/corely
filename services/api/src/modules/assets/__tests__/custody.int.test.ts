import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { assetsFixture, assetsTestDatabase, type AssetsFixture } from "./assets-fixture";

const url = assetsTestDatabase();
// The fixture clock stands at 2026-12-12T10:00:00Z.
const at = (time: string) => `2026-12-12T${time}:00.000Z`;

describe.skipIf(!url)("Equipment custody against disposable PostgreSQL", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: AssetsFixture;
  let lena: string;
  let ben: string;
  let counter = 0;

  const register = async (overrides: object = {}) => {
    const response = await f.send("post", "", {
      body: {
        assetTag: `CU-${String(++counter).padStart(4, "0")}`,
        name: "Laptop 14",
        ...overrides,
      },
    });
    expect(response.status).toBe(201);
    return response.body as { id: string; version: number };
  };
  const custody = (equipmentId: string, options: object = {}) =>
    f.sendAssets("get", `/equipment/${equipmentId}/custody`, options);
  const assign = (equipmentId: string, body: object = {}, options: object = {}) =>
    f.sendAssets("post", `/equipment/${equipmentId}/custody`, {
      body: { staffId: lena, assignedAt: at("09:00"), condition: "GOOD", ...body },
      ...options,
    });
  const held = async (overrides: object = {}) => {
    const item = await register();
    const response = await assign(item.id, overrides);
    expect(response.status).toBe(201);
    return { item, current: response.body.current as { id: string; version: number } };
  };
  const giveBack = (equipmentId: string, assignment: { id: string; version: number }, body = {}) =>
    f.sendAssets("post", `/equipment/${equipmentId}/custody/${assignment.id}/return`, {
      body: { version: assignment.version, returnedAt: at("09:30"), condition: "GOOD", ...body },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await assetsFixture(prisma);
    lena = await f.addStaff("Lena", { accountId: f.users.custodian });
    ben = await f.addStaff("Ben");
  });
  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("records a handover with custodian, time, condition and no other personnel data", async () => {
    const item = await register({ condition: "NEW" });
    const response = await assign(item.id, {
      condition: "GOOD",
      expectedReturnDate: "2027-01-31",
      note: "With charger",
    });
    expect(response.status).toBe(201);
    expect(response.body.past).toEqual([]);
    expect(response.body.access).toEqual({ canManage: true });
    expect(response.body.current).toMatchObject({
      version: 1,
      status: "ACTIVE",
      equipmentId: item.id,
      assignedAt: at("09:00"),
      conditionAtHandover: "GOOD",
      expectedReturnDate: "2027-01-31",
      requestId: null,
      note: "With charger",
      acknowledgedAt: null,
      returnedAt: null,
      custodian: { staffId: lena, displayName: "Lena", departed: false },
      mine: false,
    });
    expect(Object.keys(response.body.current.custodian).sort()).toEqual([
      "departed",
      "displayName",
      "staffId",
    ]);
    expect(response.body.current).not.toHaveProperty("recordedByUserId");

    // The condition seen at handover becomes the item's condition, with a history entry.
    const detail = await f.send("get", `/${item.id}`);
    expect(detail.body).toMatchObject({ condition: "GOOD", version: 2, held: true });
    const history = await f.send("get", `/${item.id}/history`);
    expect(history.body.items[0]).toMatchObject({
      kind: "UPDATED",
      changes: [{ field: "condition", from: "NEW", to: "GOOD" }],
    });

    const audit = await prisma.auditLog.findMany({
      where: {
        tenantId: f.tenantA,
        action: "assets.custody.assigned",
        entityId: response.body.current.id,
      },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0].details).toContain(item.id);
    expect(audit[0].details).not.toContain("Lena");
    expect(audit[0].details).not.toContain("With charger");
  });

  it("lets a register reader see only that an item is assigned, not who holds it", async () => {
    const { item } = await held();
    const detail = await f.send("get", `/${item.id}`, { actor: "viewer" });
    expect(detail.status).toBe(200);
    expect(detail.body.held).toBe(true);
    expect(detail.body.access).toMatchObject({ canReadCustody: false, canManageCustody: false });
    expect(JSON.stringify(detail.body)).not.toContain(lena);
    for (const path of [
      `/equipment/${item.id}/custody`,
      "/custody",
      "/custody/staff-options",
      "/custody/mine",
    ]) {
      expect((await f.sendAssets("get", path, { actor: "viewer" })).status).toBe(403);
    }
    expect((await assign(item.id, {}, { actor: "viewer" })).status).toBe(403);

    // Reading custody does not grant changing it.
    const auditor = await custody(item.id, { actor: "auditor" });
    expect(auditor.status).toBe(200);
    expect(auditor.body.access).toEqual({ canManage: false });
    expect((await assign(item.id, {}, { actor: "auditor" })).status).toBe(403);
    expect((await f.sendAssets("get", "/custody/staff-options", { actor: "auditor" })).status).toBe(
      403
    );
  });

  it("keeps custody exclusive under repeats, retries and a concurrent race", async () => {
    const item = await register();
    const key = randomUUID();
    const first = await assign(item.id, {}, { key });
    expect(first.status).toBe(201);
    const retry = await assign(item.id, {}, { key });
    expect(retry.status).toBe(201);
    expect(retry.body.current.id).toBe(first.body.current.id);
    expect((await assign(item.id, { staffId: ben }, { key })).body.code).toBe(
      "Assets:IDEMPOTENCY_KEY_REUSED"
    );
    const second = await assign(item.id, { staffId: ben });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("Assets:ALREADY_IN_CUSTODY");

    const raced = await register();
    const others = await Promise.all(
      Array.from({ length: 5 }, (_, index) => f.addStaff(`Racer ${index}`))
    );
    const results = await Promise.all(
      [lena, ...others].map((staffId) => assign(raced.id, { staffId }))
    );
    expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    const after = await custody(raced.id);
    expect(after.body.current).not.toBeNull();
    expect(after.body.past).toEqual([]);
    expect(
      await prisma.extKv.count({
        where: {
          tenantId: f.tenantA,
          scope: { endsWith: ":assignments" },
          key: { startsWith: `${raced.id}:` },
        },
      })
    ).toBe(1);
  });

  it("rejects unknown, foreign and archived custodians, unusable equipment and bad input", async () => {
    const item = await register();
    const elsewhere = await f.addStaff("Elsewhere", { workspaceId: f.workspaceA2 });
    const foreign = await f.addStaff("Foreign", { tenantId: f.tenantB, workspaceId: f.workspaceB });
    const gone = await f.addStaff("Gone");
    await f.archiveStaff(gone);
    for (const staffId of ["no-such-staff", elsewhere, foreign, gone]) {
      const response = await assign(item.id, { staffId });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("Assets:CUSTODIAN_UNAVAILABLE");
    }
    expect((await assign(item.id, { assignedAt: at("10:06") })).body.code).toBe(
      "Assets:INVALID_EFFECTIVE_TIME"
    );
    for (const body of [
      { assignedAt: "yesterday" },
      { condition: "PERFECT" },
      { expectedReturnDate: "2027-02-30" },
      { purchasePrice: 900 },
      { staffId: "" },
    ]) {
      expect((await assign(item.id, body)).status).toBe(400);
    }
    const repair = await register({ status: "IN_REPAIR" });
    expect((await assign(repair.id)).body.code).toBe("Assets:EQUIPMENT_NOT_ASSIGNABLE");
    const archived = await register();
    await f.send("post", `/${archived.id}/archive`, { body: { version: 1 } });
    expect((await assign(archived.id)).body.code).toBe("Assets:EQUIPMENT_NOT_ASSIGNABLE");
    expect((await assign(randomUUID())).status).toBe(404);
    expect((await custody(item.id)).body.current).toBeNull();
  });

  it("links a readable equipment request without changing it or treating approval as delivery", async () => {
    const item = await register();
    const unreadable = await assign(item.id, { requestId: "req-hidden" });
    expect(unreadable.status).toBe(400);
    expect(unreadable.body.code).toBe("Assets:REQUEST_UNAVAILABLE");
    f.linkableRequests.add("req-approved");
    const linked = await assign(item.id, { requestId: "req-approved" });
    expect(linked.status).toBe(201);
    expect(linked.body.current.requestId).toBe("req-approved");
    // The link is only checked for readability; nothing is written to the request.
    expect(f.requestLinkChecks).toEqual(["req-hidden", "req-approved", "req-approved"]);
    f.linkableRequests.delete("req-approved");
    expect((await custody(item.id)).body.current.requestId).toBeNull();
    f.linkableRequests.add("req-approved");
    expect((await custody(item.id)).body.current.requestId).toBe("req-approved");
    f.linkableRequests.delete("req-approved");

    // An approved request alone leaves the item without a holder.
    const untouched = await register();
    expect((await custody(untouched.id)).body.current).toBeNull();
  });

  it("hands over from one person to the next in a single step", async () => {
    const { item, current } = await held();
    const stale = await f.sendAssets(
      "post",
      `/equipment/${item.id}/custody/${current.id}/handover`,
      {
        body: { version: 9, toStaffId: ben, effectiveAt: at("09:30"), condition: "FAIR" },
      }
    );
    expect(stale.body.code).toBe("Assets:STALE_VERSION");
    const same = await f.sendAssets(
      "post",
      `/equipment/${item.id}/custody/${current.id}/handover`,
      {
        body: { version: 1, toStaffId: lena, effectiveAt: at("09:30"), condition: "FAIR" },
      }
    );
    expect(same.body.code).toBe("Assets:SAME_CUSTODIAN");
    const early = await f.sendAssets(
      "post",
      `/equipment/${item.id}/custody/${current.id}/handover`,
      {
        body: { version: 1, toStaffId: ben, effectiveAt: at("08:00"), condition: "FAIR" },
      }
    );
    expect(early.body.code).toBe("Assets:INVALID_EFFECTIVE_TIME");

    const body = { version: 1, toStaffId: ben, effectiveAt: at("09:30"), condition: "FAIR" };
    const path = `/equipment/${item.id}/custody/${current.id}/handover`;
    // Two managers act on the same loaded state: exactly one handover is recorded.
    const carl = await f.addStaff("Carl");
    const results = await Promise.all([
      f.sendAssets("post", path, { body }),
      f.sendAssets("post", path, { body: { ...body, toStaffId: carl } }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const after = await custody(item.id);
    expect(after.body.past).toHaveLength(1);
    expect(after.body.past[0]).toMatchObject({
      id: current.id,
      status: "RETURNED",
      returnedAt: at("09:30"),
      conditionAtReturn: "FAIR",
      custodian: { staffId: lena },
    });
    expect(after.body.current).toMatchObject({
      status: "ACTIVE",
      assignedAt: at("09:30"),
      handedOverFromId: current.id,
      conditionAtHandover: "FAIR",
    });
    expect([ben, carl]).toContain(after.body.current.staffId);
    expect((await f.send("get", `/${item.id}`)).body.condition).toBe("FAIR");
  });

  it("records a return once and keeps the earlier holder and condition visible", async () => {
    const { item, current } = await held();
    expect((await giveBack(item.id, current, { returnedAt: at("08:59") })).body.code).toBe(
      "Assets:INVALID_EFFECTIVE_TIME"
    );
    const returned = await giveBack(item.id, current, {
      condition: "DAMAGED",
      note: "Cracked lid",
    });
    expect(returned.status).toBe(201);
    expect(returned.body.current).toBeNull();
    expect(returned.body.past[0]).toMatchObject({
      status: "RETURNED",
      returnedAt: at("09:30"),
      conditionAtHandover: "GOOD",
      conditionAtReturn: "DAMAGED",
      returnNote: "Cracked lid",
    });
    const detail = await f.send("get", `/${item.id}`);
    expect(detail.body).toMatchObject({ condition: "DAMAGED", held: false });

    expect((await giveBack(item.id, current)).body.code).toBe("Assets:STALE_VERSION");
    expect((await giveBack(item.id, { id: current.id, version: 2 })).body.code).toBe(
      "Assets:CUSTODY_ENDED"
    );
    // The next holder cannot start before the previous return.
    expect((await assign(item.id, { staffId: ben, assignedAt: at("09:15") })).body.code).toBe(
      "Assets:INVALID_EFFECTIVE_TIME"
    );
    const next = await assign(item.id, {
      staffId: ben,
      assignedAt: at("09:45"),
      condition: "DAMAGED",
    });
    expect(next.status).toBe(201);
    expect(next.body.past).toHaveLength(1);
  });

  it("lets only the custodian's own account acknowledge, once", async () => {
    const { item, current } = await held();
    const path = `/equipment/${item.id}/custody/${current.id}/acknowledge`;
    // A manager cannot acknowledge on the custodian's behalf.
    expect((await f.sendAssets("post", path, { body: { version: 1 } })).status).toBe(404);
    expect(
      (await f.sendAssets("post", path, { body: { version: 1 }, actor: "viewer" })).status
    ).toBe(403);

    const mine = await f.sendAssets("get", "/custody/mine", { actor: "custodian" });
    expect(mine.status).toBe(200);
    expect(mine.body.staffLinked).toBe(true);
    const own = mine.body.items.find((entry: { id: string }) => entry.id === current.id);
    expect(own).toMatchObject({ mine: true, acknowledgedAt: null, equipment: { id: item.id } });

    const key = randomUUID();
    const done = await f.sendAssets("post", path, {
      body: { version: 1 },
      actor: "custodian",
      key,
    });
    expect(done.status).toBe(201);
    const acknowledged = done.body.items.find((entry: { id: string }) => entry.id === current.id);
    expect(acknowledged).toMatchObject({ version: 2, acknowledgedAt: "2026-12-12T10:00:00.000Z" });
    const retry = await f.sendAssets("post", path, {
      body: { version: 1 },
      actor: "custodian",
      key,
    });
    expect(retry.status).toBe(201);
    expect(
      (await f.sendAssets("post", path, { body: { version: 1 }, actor: "custodian" })).body.code
    ).toBe("Assets:STALE_VERSION");
    const again = await f.sendAssets("post", path, { body: { version: 2 }, actor: "custodian" });
    expect(again.status).toBe(201);
    expect((await custody(item.id)).body.current).toMatchObject({
      version: 2,
      acknowledgedAt: "2026-12-12T10:00:00.000Z",
    });
    expect(
      await prisma.auditLog.count({
        where: { tenantId: f.tenantA, action: "assets.custody.acknowledged", entityId: current.id },
      })
    ).toBe(1);

    // The custodian's own view needs neither the register nor the custody overview.
    expect((await f.send("get", "", { actor: "custodian" })).status).toBe(403);
    expect((await f.sendAssets("get", "/custody", { actor: "custodian" })).status).toBe(403);
    // An account without a staff profile sees an explanation instead of other people's items.
    const unlinked = await f.sendAssets("get", "/custody/mine");
    expect(unlinked.body).toEqual({ staffLinked: false, items: [] });
  });

  it("surfaces outstanding returns when a custodian leaves instead of reassigning", async () => {
    const leaver = await f.addStaff("Mara");
    const { item, current } = await held({ staffId: leaver });
    await f.archiveStaff(leaver);

    const after = await custody(item.id);
    expect(after.body.current).toMatchObject({
      id: current.id,
      status: "ACTIVE",
      custodian: { staffId: leaver, displayName: "Mara", departed: true },
    });
    const overview = await f.sendAssets("get", "/custody?departed=true");
    expect(overview.status).toBe(200);
    expect(overview.body.outstandingFromDeparted).toBe(1);
    expect(overview.body.items.map((entry: { id: string }) => entry.id)).toEqual([current.id]);
    const others = await f.sendAssets("get", "/custody?departed=false&pageSize=100");
    expect(others.body.items.map((entry: { id: string }) => entry.id)).not.toContain(current.id);
    expect(others.body.outstandingFromDeparted).toBe(1);

    // Held equipment cannot be archived away, and nobody can be handed an item by a leaver's id.
    const detail = await f.send("get", `/${item.id}`);
    const archive = await f.send("post", `/${item.id}/archive`, {
      body: { version: detail.body.version },
    });
    expect(archive.status).toBe(409);
    expect(archive.body.code).toBe("Assets:EQUIPMENT_IN_CUSTODY");
    const other = await register();
    expect((await assign(other.id, { staffId: leaver })).body.code).toBe(
      "Assets:CUSTODIAN_UNAVAILABLE"
    );

    const returned = await giveBack(item.id, current);
    expect(returned.status).toBe(201);
    expect(returned.body.past[0].custodian).toMatchObject({ displayName: "Mara", departed: true });
    expect((await f.sendAssets("get", "/custody?departed=true")).body).toMatchObject({
      total: 0,
      outstandingFromDeparted: 0,
    });
    const history = await f.sendAssets("get", `/custody?state=returned&staffId=${leaver}`);
    expect(history.body.items.map((entry: { id: string }) => entry.id)).toEqual([current.id]);
  });

  it("isolates workspaces and tenants and needs the People app", async () => {
    const { item, current } = await held();
    for (const options of [{ workspaceId: f.workspaceA2 }, { actor: "outsider" }] as const) {
      expect((await custody(item.id, options)).status).toBe(404);
      const list = await f.sendAssets("get", "/custody?state=all", options);
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({ total: 0, outstandingFromDeparted: 0 });
      const foreign = await f.sendAssets(
        "post",
        `/equipment/${item.id}/custody/${current.id}/return`,
        { body: { version: 1, returnedAt: at("09:50"), condition: "GOOD" }, ...options }
      );
      expect(foreign.status).toBe(404);
      expect(
        (await f.sendAssets("get", "/custody/staff-options", options)).body.items
      ).not.toContainEqual(expect.objectContaining({ staffId: lena }));
    }
    expect((await custody(item.id)).body.current.id).toBe(current.id);

    await f.setPeopleEnabled(f.tenantA, false);
    try {
      expect((await custody(item.id)).status).toBe(403);
      expect((await f.sendAssets("get", "/custody/mine", { actor: "custodian" })).status).toBe(403);
      // The register itself does not depend on People.
      expect((await f.send("get", `/${item.id}`)).status).toBe(200);
    } finally {
      await f.setPeopleEnabled(f.tenantA, true);
    }
  });
});

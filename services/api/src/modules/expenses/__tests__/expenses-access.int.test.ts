import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { EMAILED_EXPENSE_PREFIX } from "@corely/contracts";
import {
  createApiTestApp,
  createTestDb,
  seedDefaultTenant,
  stopSharedContainer,
  type PostgresTestDb,
} from "@corely/testkit";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { HEADER_TENANT_ID, HEADER_WORKSPACE_ID } from "../../../shared/request-context";
import {
  TOKEN_SERVICE_TOKEN,
  type TokenServicePort,
} from "../../identity/application/ports/token-service.port";

vi.setConfig({ hookTimeout: 240_000, testTimeout: 60_000 });

type Method = "get" | "post" | "patch" | "delete";
type Headers = Record<string, string>;
type WorkspaceRole = "ADMIN" | "MEMBER";

const payload = {
  merchantName: "Synthetic vendor",
  expenseDate: "2026-11-12",
  totalAmountCents: 1_337,
  currency: "EUR",
  category: "office_supplies",
};

const byIdRoutes: Array<[Method, string, object?]> = [
  ["get", ""],
  ["patch", "", { merchantName: "Changed" }],
  ["delete", ""],
  ["post", "/archive"],
  ["post", "/unarchive"],
  ["post", "/transition", { to: "SUBMITTED" }],
];
const writeRoutes = byIdRoutes.filter(([method]) => method !== "get");

describe("Business expense API access", () => {
  let app: INestApplication;
  let db: PostgresTestDb;
  let tenantId: string;
  let workspaceId: string;
  let siblingWorkspaceId: string;
  let other: { tenantId: string; workspaceId: string };
  let writer: Headers;
  let reader: Headers;
  let noAccess: Headers;
  let reviewer: Headers;
  let writerId: string;

  beforeAll(async () => {
    db = await createTestDb();
    app = await createApiTestApp(db, (nest) =>
      nest.useGlobalFilters(new ProblemDetailsExceptionFilter())
    );

    other = await seedDefaultTenant(app);
    ({ tenantId, workspaceId } = await seedDefaultTenant(app));
    const { legalEntityId } = await db.client.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
    });
    const sibling = await db.client.workspace.create({
      data: { tenantId, legalEntityId, name: "Sibling workspace" },
    });
    siblingWorkspaceId = sibling.id;

    const write = await member(["expenses.read", "expenses.write"], "MEMBER");
    writer = write.headers;
    writerId = write.userId;
    reader = (await member(["expenses.read"], "MEMBER")).headers;
    noAccess = (await member([], "MEMBER")).headers;
    reviewer = (await member(["expenses.read", "expenses.write"], "ADMIN")).headers;
  });

  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  async function member(permissions: string[], workspaceRole: WorkspaceRole) {
    const email = `${randomUUID()}@example.invalid`;
    const user = await db.client.user.create({
      data: { email, name: "Synthetic user", status: "ACTIVE", passwordHash: "not-a-login" },
    });
    const role = await db.client.role.create({ data: { tenantId, name: randomUUID() } });
    await db.client.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await db.client.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: workspaceRole, status: "ACTIVE" },
    });
    await db.client.rolePermissionGrant.createMany({
      data: permissions.map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW" as const,
      })),
    });
    const token = app.get<TokenServicePort>(TOKEN_SERVICE_TOKEN, { strict: false });
    const authorization = `Bearer ${token.generateAccessToken({
      userId: user.id,
      email,
      tenantId,
      roleIds: [role.id],
    })}`;
    return { userId: user.id, headers: { authorization, [HEADER_WORKSPACE_ID]: workspaceId } };
  }

  function seedExpense(scopeId: string, id: string = randomUUID()) {
    return db.client.expense.create({
      data: {
        id,
        tenantId: scopeId,
        merchantName: "Synthetic vendor",
        expenseDate: new Date("2026-11-12"),
        totalAmountCents: 1_337,
        currency: "EUR",
        status: id.startsWith(EMAILED_EXPENSE_PREFIX) ? "SUBMITTED" : "DRAFT",
      },
    });
  }

  const send = (method: Method, path: string, headers: Headers, body?: object) =>
    request(app.getHttpServer())[method](path).set(headers).send(body);

  const find = (id: string) => db.client.expense.findUniqueOrThrow({ where: { id } });

  it("requires sign-in on every route and changes nothing without it", async () => {
    const selectors = { [HEADER_TENANT_ID]: tenantId, [HEADER_WORKSPACE_ID]: workspaceId };
    const expense = await seedExpense(workspaceId);
    const emailed = await seedExpense(workspaceId, `${EMAILED_EXPENSE_PREFIX}${randomUUID()}`);
    const count = await db.client.expense.count();

    const statuses: Record<string, number> = {
      create: (await send("post", "/expenses", selectors, payload)).status,
      createWithBodyTenant: (await send("post", "/expenses", {}, { ...payload, tenantId })).status,
      list: (await send("get", "/expenses", selectors)).status,
    };
    for (const { id } of [expense, emailed]) {
      for (const [method, suffix, body] of byIdRoutes) {
        statuses[`${method} ${id}${suffix}`] = (
          await send(method, `/expenses/${id}${suffix}`, selectors, body)
        ).status;
      }
    }

    expect(statuses).toEqual(
      Object.fromEntries(Object.keys(statuses).map((route) => [route, 401]))
    );
    expect(await db.client.expense.count()).toBe(count);
    expect(await find(expense.id)).toEqual(expense);
    expect(await find(emailed.id)).toEqual(emailed);
  });

  it("requires expenses.read to view and expenses.write to change", async () => {
    const expense = await seedExpense(workspaceId);
    const path = `/expenses/${expense.id}`;
    const count = await db.client.expense.count();

    expect((await send("get", "/expenses", noAccess)).status).toBe(403);
    expect((await send("get", path, noAccess)).status).toBe(403);
    expect((await send("get", "/expenses", reader)).status).toBe(200);
    expect((await send("get", path, reader)).status).toBe(200);

    for (const headers of [noAccess, reader]) {
      expect((await send("post", "/expenses", headers, payload)).status).toBe(403);
      for (const [method, suffix, body] of writeRoutes) {
        expect((await send(method, `${path}${suffix}`, headers, body)).status).toBe(403);
      }
    }
    expect(await db.client.expense.count()).toBe(count);
    expect(await find(expense.id)).toEqual(expense);
  });

  it("hides expenses that belong to another tenant or workspace", async () => {
    for (const scopeId of [other.workspaceId, other.tenantId, siblingWorkspaceId]) {
      const foreign = await seedExpense(scopeId);
      for (const [method, suffix, body] of byIdRoutes) {
        const res = await send(method, `/expenses/${foreign.id}${suffix}`, writer, body);
        expect(res.status, `${method} ${suffix}`).toBe(404);
      }
      expect(await find(foreign.id)).toEqual(foreign);
    }
    // Selecting a workspace the user cannot access is refused before any lookup.
    for (const id of [other.workspaceId, siblingWorkspaceId]) {
      const headers = { ...writer, [HEADER_WORKSPACE_ID]: id };
      expect((await send("get", "/expenses", headers)).status).toBe(403);
      expect((await send("post", "/expenses", headers, payload)).status).toBe(403);
    }
  });

  it("takes the scope and creator from the signed-in user, not the request", async () => {
    const res = await send(
      "post",
      "/expenses",
      {
        ...writer,
        [HEADER_TENANT_ID]: other.tenantId,
        "x-idempotency-key": randomUUID(),
      },
      { ...payload, tenantId: other.workspaceId, createdByUserId: "someone-else" }
    );

    expect(res.status).toBe(201);
    expect(res.body.expense.tenantId).toBe(workspaceId);
    expect(await find(res.body.expense.id)).toMatchObject({
      tenantId: workspaceId,
      createdByUserId: writerId,
    });
    expect(await db.client.expense.count({ where: { id: res.body.expense.id } })).toBe(1);
  });

  it("keeps the signed-in create, view, edit and transition flow working", async () => {
    const created = await send(
      "post",
      "/expenses",
      { ...writer, "x-idempotency-key": randomUUID() },
      payload
    );
    expect(created.status).toBe(201);
    const path = `/expenses/${created.body.expense.id}`;

    const edited = await send("patch", path, writer, { merchantName: "Changed vendor" });
    expect(edited.status).toBe(200);
    expect((await send("post", `${path}/transition`, writer, { to: "SUBMITTED" })).status).toBe(
      201
    );
    const viewed = await send("get", path, reader);
    expect(viewed.body.expense).toMatchObject({
      merchantName: "Changed vendor",
      status: "SUBMITTED",
    });
    const listed = await send("get", "/expenses?pageSize=100", reader);
    expect(listed.body.items.map(({ id }: { id: string }) => id)).toContain(
      created.body.expense.id
    );
  });

  it("keeps the emailed receipt rules on top of the permission check", async () => {
    const emailed = await seedExpense(workspaceId, `${EMAILED_EXPENSE_PREFIX}${randomUUID()}`);
    const path = `/expenses/${emailed.id}`;
    const approve = { to: "APPROVED" };

    expect((await send("get", path, noAccess)).status).toBe(403);
    const asReader = await send("get", path, reader);
    expect(asReader.status).toBe(200);
    expect(asReader.body.expense.receipts).toEqual([]);
    const asReviewer = await send("get", path, reviewer);
    expect(asReviewer.body.expense.receipts).toHaveLength(1);

    const listed = await send("get", "/expenses?pageSize=100", reader);
    expect(listed.body.items.map(({ id }: { id: string }) => id)).toContain(emailed.id);

    expect((await send("post", `${path}/transition`, writer, approve)).status).toBe(403);
    expect((await find(emailed.id)).status).toBe("SUBMITTED");
    expect((await send("post", `${path}/transition`, reviewer, approve)).status).toBe(201);
    expect((await find(emailed.id)).status).toBe("APPROVED");
  });
});

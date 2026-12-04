import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgresTestDb } from "@corely/testkit";
import {
  createApiTestApp,
  createTestDb,
  seedDefaultTenant,
  stopSharedContainer,
} from "@corely/testkit";
import { HEADER_TENANT_ID, HEADER_WORKSPACE_ID } from "@shared/request-context";

vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

describe("Tax Deductible Expenses Calculation (Integration)", () => {
  let app: INestApplication;
  let server: any;
  let db: PostgresTestDb;
  let tenantId: string;
  let userId: string;
  let workspaceId: string;

  beforeAll(async () => {
    db = await createTestDb();
    app = await createApiTestApp(db);
    server = app.getHttpServer();
  });

  beforeEach(async () => {
    await db.reset();
    const seed = await seedDefaultTenant(app);
    tenantId = seed.tenantId;
    userId = seed.userId;

    const workspace = await db.client.workspace.findFirst({ where: { tenantId } });
    workspaceId = workspace!.id;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (db) {
      await db.down();
    }
    await stopSharedContainer();
  });

  it("includes approved expenses when recalculating an annual income filing", async () => {
    const headers = {
      [HEADER_TENANT_ID]: tenantId,
      [HEADER_WORKSPACE_ID]: workspaceId,
      "x-user-id": userId,
    };
    const expense = await request(server).post("/expenses").set(headers).send({
      merchantName: "Office Supplies Co",
      totalAmountCents: 12000,
      currency: "EUR",
      category: "OFFICE_SUPPLIES",
      expenseDate: "2025-03-15",
      idempotencyKey: "exp-test-1",
    });
    expect(expense.status).toBe(201);

    for (const to of ["SUBMITTED", "APPROVED"]) {
      const transition = await request(server)
        .post(`/expenses/${expense.body.id}/transition`)
        .set(headers)
        .send({ to });
      expect(transition.status).toBe(201);
    }

    const createdFiling = await request(server)
      .post("/tax/filings")
      .set(headers)
      .send({ type: "income-annual", year: 2025 });
    expect(createdFiling.status).toBe(201);

    const recalculated = await request(server)
      .post(`/tax/filings/${createdFiling.body.id}/recalculate`)
      .set(headers);
    expect(recalculated.status).toBe(200);
    expect(recalculated.body.filing.totals.deductibleExpensesCents).toBe(12000);
  });
});

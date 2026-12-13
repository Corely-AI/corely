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
import { CreateExpenseOutputSchema } from "@corely/contracts";
import { HEADER_TENANT_ID } from "@shared/request-context";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("Expense contract responses", () => {
  let app: INestApplication;
  let server: any;
  let db: PostgresTestDb;
  let tenantId: string;
  let userId: string;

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
  });

  afterAll(async () => {
    await app.close();
    await db.down();
    await stopSharedContainer();
  });

  it("matches the CreateExpenseOutput contract", async () => {
    const res = await request(server)
      .post("/expenses")
      .set(HEADER_TENANT_ID, tenantId)
      .set("x-user-id", userId)
      .send({
        merchant: "Contract Vendor",
        totalCents: 1010,
        currency: "USD",
        category: "Software",
        issuedAt: new Date("2024-07-01").toISOString(),
        idempotencyKey: "contract-key",
      });

    const parsed = CreateExpenseOutputSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (!parsed.success) {
      // Should fail fast with helpful diagnostics
      console.error(parsed.error.format());
    }

    expect(res.body.expense).toBeTruthy();
    expect(res.body.expense.merchantName ?? res.body.expense.merchant).toBe("Contract Vendor");
  });
});

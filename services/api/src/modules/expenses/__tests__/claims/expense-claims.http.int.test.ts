import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Boots the real module graph, so this also proves dependency injection and route registration.
const database = process.env.EXPENSE_CLAIM_TEST_DATABASE_URL;

describe.skipIf(!database)("expense claim routes", { timeout: 120_000 }, () => {
  let app: INestApplication;
  beforeAll(async () => {
    process.env.DATABASE_URL = database;
    const { AppModule } = await import("../../../../app.module");
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.init();
  }, 120_000);
  afterAll(() => app?.close());

  it("refuses every claim route without a signed-in user", async () => {
    const id = randomUUID();
    const http = request(app.getHttpServer());
    const context = { "x-tenant-id": "tenant-a", "x-workspace-id": "workspace-a" };
    const responses = await Promise.all([
      http.get("/expense-claims").set(context),
      http.get("/expense-claims/options").set(context),
      http.get(`/expense-claims/${id}`).set(context),
      http.post("/expense-claims").set(context).send({}),
      http.patch(`/expense-claims/${id}`).set(context).send({}),
      http.post(`/expense-claims/${id}/submit`).set(context).send({ version: 1 }),
      http.post(`/expense-claims/${id}/decision`).set(context).send({ version: 1 }),
      http.get(`/expense-claims/${id}/duplicates`).set(context),
      http.post(`/expense-claims/${id}/receipts/${id}/reading`).set(context),
      http.get("/expense-claims/exports").set(context),
      http.post("/expense-claims/exports").set(context),
      http.get(`/expense-claims/exports/${id}`).set(context),
      http.get(`/expense-claims/exports/${id}/csv`).set(context),
      http.post(`/expense-claims/${id}/reimbursements`).set(context).send({}),
      http.post(`/expense-claims/${id}/reimbursements/${id}/void`).set(context).send({}),
      http.post(`/expense-claims/${id}/reopen`).set(context).send({}),
      http.get("/expense-claims/review-settings").set(context),
      http.put("/expense-claims/review-settings").set(context).send({}),
      http.post(`/expense-claims/${id}/receipts`).set(context).send({}),
      http.get(`/expense-claims/${id}/receipts/${id}/download`).set(context),
    ]);
    expect(responses.map(({ status }) => status)).toEqual(responses.map(() => 401));
  });
});

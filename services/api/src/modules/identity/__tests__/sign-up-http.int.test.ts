import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type PostgresTestDb,
  createApiTestApp,
  createTestDb,
  stopSharedContainer,
} from "@corely/testkit";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("POST /auth/signup (Postgres)", () => {
  let app: INestApplication;
  let db: PostgresTestDb;

  beforeAll(async () => {
    db = await createTestDb();
    app = await createApiTestApp(db, (api) =>
      api.useGlobalFilters(new ProblemDetailsExceptionFilter())
    );
  });

  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  const signUp = (email: string, options: { key?: string; password?: string } = {}) => {
    const call = request(app.getHttpServer()).post("/auth/signup");
    if (options.key !== undefined) {
      call.set("X-Idempotency-Key", options.key);
    }
    return call.send({
      email,
      password: options.password ?? "password123",
      userName: "Same Name",
    });
  };

  it.each([
    ["without a key", undefined],
    ["with an empty key", ""],
  ])("treats signups %s as separate requests", async (label, key) => {
    const prefix = label.replaceAll(" ", "-");
    const responses = await Promise.all(
      ["one", "two"].map((name) => signUp(`${prefix}-${name}@example.test`, { key }))
    );

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    expect(responses.map(({ body }) => body.email)).toEqual([
      `${prefix}-one@example.test`,
      `${prefix}-two@example.test`,
    ]);
    expect(responses[0].body.tenantId).not.toBe(responses[1].body.tenantId);
  });

  it("replays only the original request for a key", async () => {
    const email = "http-replay@example.test";
    const created = await signUp(email, { key: "http-replay" });
    expect(created.status).toBe(201);

    const retried = await signUp(email, { key: "http-replay" });
    expect(retried.status).toBe(201);
    expect(retried.body).toEqual(created.body);

    for (const changed of [
      await signUp("http-replay-other@example.test", { key: "http-replay" }),
      await signUp(email, { key: "http-replay", password: "different-password" }),
    ]) {
      expect(changed.status).toBe(409);
      expect(changed.body.code).toBe("idempotency_key_reused");
      expect(changed.body).not.toHaveProperty("accessToken");
    }
  });

  it("reports a registered email with the existing conflict code", async () => {
    await signUp("http-registered@example.test");
    const duplicate = await signUp("http-registered@example.test");

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("conflict");
  });
});

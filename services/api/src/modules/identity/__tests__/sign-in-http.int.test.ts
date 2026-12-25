import type { INestApplication } from "@nestjs/common";
import bcrypt from "bcrypt";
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

const PASSWORD = "password123";

describe("POST /auth/login with a shared idempotency key (Postgres)", () => {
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

  const createAccount = async (email: string, password = PASSWORD) => {
    const created = await request(app.getHttpServer())
      .post("/auth/signup")
      .send({ email, password, userName: email });
    expect(created.status).toBe(201);
    return created.body as { userId: string; tenantId: string };
  };

  const signIn = (key: string, email: string, password = PASSWORD, tenantId?: string) =>
    request(app.getHttpServer())
      .post("/auth/login")
      .set("X-Idempotency-Key", key)
      .send({ email, password, tenantId, idempotencyKey: key });

  const expectRejected = (
    response: { status: number; body: Record<string, unknown> },
    status: number
  ) => {
    expect(response.status).toBe(status);
    expect(response.body).not.toHaveProperty("accessToken");
    expect(response.body).not.toHaveProperty("refreshToken");
  };

  it("signs in each email to its own account", async () => {
    const first = await createAccount("email-one@example.test");
    const second = await createAccount("email-two@example.test", "another-password");
    await signIn("email", "email-one@example.test").expect(201);

    const other = await signIn("email", "email-two@example.test", "another-password");
    expect(other.status).toBe(201);
    expect(other.body).toMatchObject({ userId: second.userId, tenantId: second.tenantId });
    expect(other.body.userId).not.toBe(first.userId);

    expectRejected(await signIn("email", "email-unknown@example.test"), 401);
  });

  it.each([
    ["without a tenant", false],
    ["with a tenant", true],
  ])("rejects a wrong password %s", async (label, withTenant) => {
    const key = label.replaceAll(" ", "-");
    const email = `${key}@example.test`;
    const account = await createAccount(email);
    const tenantId = withTenant ? account.tenantId : undefined;
    await signIn(key, email, PASSWORD, tenantId).expect(201);

    expectRejected(await signIn(key, email, "wrong-password", tenantId), 401);
  });

  it("gives a repeated request its own working session", async () => {
    const email = "repeat@example.test";
    const { userId, tenantId } = await createAccount(email);

    const first = await signIn("repeat", email);
    const repeated = await signIn("repeat", ` ${email.toUpperCase()} `);

    for (const response of [first, repeated]) {
      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({ userId, tenantId, email });
    }
    expect(repeated.body.refreshToken).not.toBe(first.body.refreshToken);
    for (const { body } of [first, repeated]) {
      await request(app.getHttpServer())
        .post("/auth/refresh")
        .send({ refreshToken: body.refreshToken })
        .expect(201);
    }
  });

  it("handles requests that run at the same time separately", async () => {
    const email = "parallel@example.test";
    const { userId } = await createAccount(email);
    const sessionsBefore = await db.client.refreshToken.count({ where: { userId } });

    const [first, second, wrong] = await Promise.all([
      signIn("parallel", email),
      signIn("parallel", email),
      signIn("parallel", email, "wrong-password"),
    ]);

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.refreshToken).not.toBe(second.body.refreshToken);
    expectRejected(wrong, 401);
    expect(await db.client.refreshToken.count({ where: { userId } })).toBe(sessionsBefore + 2);
  });

  it("uses the current password for a repeated request", async () => {
    const email = "password-change@example.test";
    const { userId } = await createAccount(email);
    await signIn("password-change", email).expect(201);

    await db.client.user.update({
      where: { id: userId },
      data: { passwordHash: await bcrypt.hash("new-password", 4) },
    });

    expectRejected(await signIn("password-change", email), 401);
    await signIn("password-change", email, "new-password").expect(201);
  });

  it("uses the current tenant status and memberships for a repeated request", async () => {
    const email = "access-change@example.test";
    const { userId, tenantId } = await createAccount(email);
    await signIn("access-change", email).expect(201);

    await db.client.tenant.update({ where: { id: tenantId }, data: { status: "SUSPENDED" } });
    expectRejected(await signIn("access-change", email), 403);

    await db.client.tenant.update({ where: { id: tenantId }, data: { status: "ACTIVE" } });
    await signIn("access-change", email).expect(201);

    await db.client.membership.deleteMany({ where: { userId } });
    expectRejected(await signIn("access-change", email), 403);
  });

  it("reports a malformed email as a client error", async () => {
    expectRejected(await signIn("malformed", "a@b"), 400);
  });

  it("does not save sign-in responses", async () => {
    const email = "not-saved@example.test";
    await createAccount(email);
    await signIn("not-saved", email).expect(201);

    expect(await db.client.idempotencyKey.count({ where: { key: "not-saved" } })).toBe(0);
  });
});

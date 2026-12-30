import { createHmac, randomUUID } from "node:crypto";
import { EnvService, envSchema } from "@corely/config";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { ConflictError, ForbiddenError, ValidationError, type AuditPort } from "@corely/kernel";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SupportEmailRouting } from "../application/support-email/support-email-routing";
import { PrismaSupportEmailStore } from "../infrastructure/support-email/prisma-support-email-store";
import { SupportEmailWebhookController } from "../http/support-email-webhook.controller";

const database = process.env.SUPPORT_EMAIL_TEST_DATABASE_URL;

describe.skipIf(!database)("support email routing against disposable PostgreSQL", () => {
  const first = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: randomUUID() };
  const second = { tenantId: first.workspaceId, workspaceId: randomUUID(), userId: randomUUID() };
  const otherInFirstTenant = { ...first, workspaceId: randomUUID() };
  const scopes = [first, second, otherInFirstTenant];
  const key = Buffer.from("synthetic-support-email-test-secret");
  const secret = `whsec_${key.toString("base64")}`;
  const admin = vi.fn(async (actor: { tenantId: string; workspaceId: string; userId: string }) => {
    if (
      !scopes.some(
        (scope) =>
          scope.tenantId === actor.tenantId &&
          scope.workspaceId === actor.workspaceId &&
          scope.userId === actor.userId
      )
    ) {
      throw new ForbiddenError("Workspace administrator required");
    }
  });
  const active = vi.fn(async () => true);
  const appEnabled = vi.fn(async () => true);
  const audit = { log: vi.fn<AuditPort["log"]>(async () => {}) };
  let now = new Date("2026-12-29T10:00:00Z");
  let prisma: PrismaService;
  let routing: SupportEmailRouting;
  let webhook: SupportEmailWebhookController;

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_988_test(?:_\w+)?$/.test(target.pathname)
    ) {
      throw new Error(
        "SUPPORT_EMAIL_TEST_DATABASE_URL must point to a local corely_988_test database"
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    const env = new EnvService(
      envSchema.parse({ DATABASE_URL: database, SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET: secret })
    );
    routing = new SupportEmailRouting({
      store: new PrismaSupportEmailStore(new PrismaExtKvAdapter(prisma), prisma),
      unitOfWork: new PrismaUnitOfWork(prisma),
      audit,
      clock: { now: () => now },
      available: true,
      authorizeAdmin: admin,
      excludedReplyAddresses: () => ["sender@example.test", "replies@example.test"],
      activeWorkspace: active,
      appEnabled,
    });
    webhook = new SupportEmailWebhookController(env, routing, { accept: vi.fn() });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.extKv.deleteMany({
        where: { tenantId: { in: [first.tenantId, second.tenantId] }, moduleId: "issues" },
      });
      await prisma.onModuleDestroy();
    }
  });

  function signedEvent(to: string[], subject: string, valid = true) {
    const id = randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: id,
        to,
        subject,
        attachments: [],
        received_for: ["decoy@inbound.corely.one"],
      },
    });
    const signature = createHmac("sha256", key)
      .update(`${id}.${timestamp}.${payload}`)
      .digest("base64");
    const headers: Record<string, string> = {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": valid ? `v1,${signature}` : "v1,invalid",
    };
    return {
      rawBody: Buffer.from(payload),
      header: (name: string) => headers[name],
    } as RawBodyRequest<Request>;
  }

  it("isolates overlapping identifiers, requires admins and keeps revoked addresses inactive", async () => {
    await expect(routing.settings({ ...first, userId: second.userId })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(
      routing.update(
        { ...first, workspaceId: second.workspaceId },
        { action: "enable", expectedRevision: 0 }
      )
    ).rejects.toBeInstanceOf(ForbiddenError);

    const initial = await routing.update(first, { action: "enable", expectedRevision: 0 });
    const other = await routing.update(second, { action: "enable", expectedRevision: 0 });
    expect(initial.address).toMatch(/^support-[0-9a-f]{32}@inbound\.corely\.one$/);
    expect(other.address).not.toEqual(initial.address);
    const target = initial.address!;
    await expect(
      routing.resolveRecipients([target.toUpperCase(), target, "normal@corely.one"])
    ).resolves.toEqual({ tenantId: first.tenantId, workspaceId: first.workspaceId });
    await expect(routing.resolveRecipients([target, other.address!])).resolves.toBeNull();
    await expect(
      routing.resolveRecipients([target, "unknown@inbound.corely.one"])
    ).resolves.toBeNull();
    await expect(
      routing.resolveRecipients([target.replace("inbound.", "expense.")])
    ).resolves.toBeNull();

    active.mockResolvedValueOnce(false);
    await expect(routing.resolveRecipients([target])).resolves.toBeNull();
    appEnabled.mockResolvedValueOnce(false);
    await expect(routing.resolveRecipients([target])).resolves.toBeNull();

    const paused = await routing.update(first, {
      action: "pause",
      expectedRevision: initial.revision,
    });
    expect(paused.address).toBeNull();
    await expect(routing.resolveRecipients([target])).resolves.toBeNull();
    const resumed = await routing.update(first, {
      action: "enable",
      expectedRevision: paused.revision,
    });
    expect(resumed.address).toBe(target);

    const rotations = await Promise.allSettled([
      routing.update(first, { action: "rotate", expectedRevision: resumed.revision }),
      routing.update(first, { action: "rotate", expectedRevision: resumed.revision }),
    ]);
    expect(rotations.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(rotations).toContainEqual({ status: "rejected", reason: expect.any(ConflictError) });
    await expect(routing.resolveRecipients([target])).resolves.toBeNull();
    const rotated = await routing.settings(first);
    expect(rotated.address).not.toEqual(target);
    await expect(routing.resolveRecipients([rotated.address!])).resolves.toEqual({
      tenantId: first.tenantId,
      workspaceId: first.workspaceId,
    });
    expect(
      audit.log.mock.calls.filter(([entry]) => entry.action === "support-email.rotate")
    ).toHaveLength(1);
    expect(JSON.stringify(audit.log.mock.calls.map(([entry]) => entry))).not.toContain(target);
  });

  it("only confirms a current signed setup test and safely handles retries", async () => {
    const enabled = await routing.update(otherInFirstTenant, {
      action: "enable",
      expectedRevision: 0,
    });
    const address = enabled.address!;
    await expect(
      webhook.receive(signedEvent([address], "customer message"))
    ).resolves.toBeUndefined();

    const pending = await routing.update(otherInFirstTenant, {
      action: "start-test",
      expectedRevision: enabled.revision,
    });
    const subject = pending.pendingTest!.subject;
    await expect(webhook.receive(signedEvent([address], subject, false))).rejects.toMatchObject({
      status: 401,
    });
    await webhook.receive(signedEvent(["unknown@inbound.corely.one"], subject));
    expect((await routing.settings(otherInFirstTenant)).lastSuccessfulTestAt).toBeNull();

    const signed = signedEvent([address], subject);
    await Promise.all([webhook.receive(signed), webhook.receive(signed)]);
    const passed = await routing.settings(otherInFirstTenant);
    expect(passed).toMatchObject({
      lastSuccessfulTestAt: now.toISOString(),
      pendingTest: null,
      revision: pending.revision + 1,
    });
    expect(
      audit.log.mock.calls.filter(([entry]) => entry.action === "support-email.test-received")
    ).toHaveLength(1);

    const newTest = await routing.update(otherInFirstTenant, {
      action: "start-test",
      expectedRevision: passed.revision,
    });
    now = new Date(newTest.pendingTest!.expiresAt);
    await webhook.receive(signedEvent([address], newTest.pendingTest!.subject));
    expect(await routing.settings(otherInFirstTenant)).toEqual(newTest);

    const rotated = await routing.update(otherInFirstTenant, {
      action: "rotate",
      expectedRevision: newTest.revision,
    });
    await webhook.receive(signedEvent([address], newTest.pendingTest!.subject));
    expect(await routing.settings(otherInFirstTenant)).toEqual(rotated);
  });

  it("stores, isolates and clears exact workspace CC defaults with revision protection", async () => {
    const initial = await routing.settings(first);
    expect(initial.defaultCc).toEqual([]);
    await expect(
      routing.update(
        { ...first, userId: second.userId },
        {
          action: "set-default-cc",
          expectedRevision: initial.revision,
          defaultCc: ["copy@example.test"],
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenError);
    for (const address of [initial.address!, "sender@example.test", "replies@example.test"]) {
      await expect(
        routing.update(first, {
          action: "set-default-cc",
          expectedRevision: initial.revision,
          defaultCc: [address],
        })
      ).rejects.toBeInstanceOf(ValidationError);
    }
    const defaultCc = ["copy1@example.test", "copy2@example.test"];
    const configured = await routing.update(first, {
      action: "set-default-cc",
      expectedRevision: initial.revision,
      defaultCc,
    });
    expect(configured).toMatchObject({ defaultCc, address: initial.address });
    await expect(routing.replyDefaults(first)).resolves.toEqual(defaultCc);
    await expect(routing.replyDefaults(second)).resolves.toEqual([]);
    await expect(routing.replyDefaults(otherInFirstTenant)).resolves.toEqual([]);
    await expect(
      routing.update(first, {
        action: "set-default-cc",
        expectedRevision: initial.revision,
        defaultCc: [],
      })
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      routing.update(first, {
        action: "set-default-cc",
        expectedRevision: configured.revision,
        defaultCc: [],
      })
    ).resolves.toMatchObject({ defaultCc: [], address: initial.address });
  });
});

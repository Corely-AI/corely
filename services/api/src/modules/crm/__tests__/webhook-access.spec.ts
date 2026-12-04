import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { PrismaService } from "@corely/data";
import { ok } from "@corely/kernel";
import { mockDeep } from "vitest-mock-extended";
import request from "supertest";
import { createHmac } from "node:crypto";
import { CommunicationsWebhookController } from "../adapters/http/communications.controller";
import { CrmApplication } from "../application/crm.application";
import { IntegrationConnectionResolverService } from "../../integrations";
import { TenantEntitlementService } from "../../platform/public";
describe("CRM webhook authentication and routing", () => {
  let app: INestApplication,
    secret = "",
    serviceToken = "";
  const commands = {
    processCommunicationWebhook: { execute: vi.fn(async () => ok({ ok: true })) },
    processResendInboundEmail: { execute: vi.fn(async () => ok({ ok: true })) },
  };
  const tenant = vi.fn(async (): Promise<string | null> => "tenant-a"),
    enabled = vi.fn(async () => true);
  const bytes = Buffer.from("synthetic-local-webhook-signature-key");
  const configuredSecret = "whsec_" + bytes.toString("base64");
  beforeAll(async () => {
    const env = mockDeep<EnvService>();
    Object.defineProperty(env, "RESEND_WEBHOOK_SECRET", { get: () => secret });
    Object.defineProperty(env, "WORKER_API_SERVICE_TOKEN", { get: () => serviceToken });
    const module = await Test.createTestingModule({
      controllers: [CommunicationsWebhookController],
      providers: [
        { provide: CrmApplication, useValue: commands },
        { provide: EnvService, useValue: env },
        { provide: PrismaService, useValue: mockDeep<PrismaService>() },
        {
          provide: IntegrationConnectionResolverService,
          useValue: { resolveResendWebhookTenant: tenant },
        },
        { provide: TenantEntitlementService, useValue: { isAppEnabled: enabled } },
      ],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    await app.init();
  });
  beforeEach(() => {
    secret = "";
    serviceToken = "";
    tenant.mockResolvedValue("tenant-a");
    enabled.mockResolvedValue(true);
    vi.clearAllMocks();
  });
  afterAll(async () => {
    await app?.close();
  });
  const event = {
    tenantId: "tenant-a",
    externalMessageId: "synthetic-message",
    eventType: "delivered",
    eventTimestamp: "2026-12-04T00:00:00.000Z",
    payload: {},
  };
  const inbound = {
    type: "email.received",
    data: {
      email_id: "synthetic-received",
      to: ["sales@example.test"],
      from: "buyer@example.test",
      subject: "Synthetic inbound",
    },
  };
  function signed(body: unknown = inbound, suppliedTimestamp?: string) {
    const raw = JSON.stringify(body),
      timestamp = suppliedTimestamp ?? Math.floor(Date.now() / 1000).toString(),
      id = "msg-synthetic";
    const signature = createHmac("sha256", bytes)
      .update(id + "." + timestamp + "." + raw)
      .digest("base64");
    return request(app.getHttpServer())
      .post("/webhooks/resend/inbound")
      .set("Content-Type", "application/json")
      .set("svix-id", id)
      .set("svix-timestamp", timestamp)
      .set("svix-signature", "v1," + signature)
      .send(raw);
  }
  it("rejects unconfigured or unauthenticated generic updates before the owning command", async () => {
    await request(app.getHttpServer())
      .post("/webhooks/example/email")
      .set("x-tenant-id", "tenant-a")
      .send(event)
      .expect(401);
    expect(commands.processCommunicationWebhook.execute).not.toHaveBeenCalled();
  });
  it("authenticates generic callbacks, rejects scope conflicts and awaits processing failures", async () => {
    serviceToken = "synthetic-service-token";
    const post = (body: unknown = event, token = serviceToken) =>
      request(app.getHttpServer())
        .post("/webhooks/example/email")
        .set("x-tenant-id", "tenant-a")
        .set("x-service-token", token)
        .send(body);
    await post(event, "wrong-token").expect(401);
    await post({ ...event, tenantId: "tenant-b" }).expect(401);
    expect(commands.processCommunicationWebhook.execute).not.toHaveBeenCalled();
    await post().expect(201);
    expect(commands.processCommunicationWebhook.execute).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "tenant-a", providerKey: "example" }),
      expect.objectContaining({ tenantId: "tenant-a", userId: "system-worker" })
    );
    commands.processCommunicationWebhook.execute.mockRejectedValueOnce(
      new Error("Synthetic processing failure")
    );
    await post().expect(500);
    enabled.mockResolvedValue(false);
    await post().expect(403);
  });
  it("verifies the raw signature with the installed provider SDK before resolving recipient authority", async () => {
    secret = configuredSecret;
    await signed().expect(201);
    expect(tenant).toHaveBeenCalledWith(["sales@example.test"]);
    expect(commands.processResendInboundEmail.execute).toHaveBeenCalledWith(
      { tenantId: "tenant-a", payload: inbound },
      expect.objectContaining({ tenantId: "tenant-a" })
    );
    commands.processResendInboundEmail.execute.mockClear();
    await signed().set("x-tenant-id", "tenant-b").expect(403);
    await signed({ ...inbound, tenantId: "tenant-b" }).expect(403);
    expect(commands.processResendInboundEmail.execute).not.toHaveBeenCalled();
  });
  it("rejects invalid and expired signatures before any routing query", async () => {
    secret = configuredSecret;
    await signed().set("svix-signature", "v1,invalid").expect(401);
    await signed(inbound, String(Math.floor(Date.now() / 1000) - 600)).expect(401);
    await request(app.getHttpServer()).post("/webhooks/resend/inbound").send(inbound).expect(401);
    expect(tenant).not.toHaveBeenCalled();
    expect(commands.processResendInboundEmail.execute).not.toHaveBeenCalled();
  });
  it("rejects ambiguous or disabled recipients without falling back to caller tenant hints", async () => {
    secret = configuredSecret;
    tenant.mockResolvedValueOnce(null);
    await signed().set("x-tenant-id", "tenant-a").expect(400);
    enabled.mockResolvedValue(false);
    await signed().expect(403);
    expect(commands.processResendInboundEmail.execute).not.toHaveBeenCalled();
  });
  it("rejects unsupported events and excessive recipient structures before routing", async () => {
    secret = configuredSecret;
    await signed({ ...inbound, type: "email.sent" }).expect(400);
    await signed({
      ...inbound,
      data: {
        ...inbound.data,
        to: Array.from({ length: 101 }, (_, index) => "recipient" + index + "@example.test"),
      },
    }).expect(400);
    await signed({ ...inbound, data: { ...inbound.data, to: "x".repeat(32769) } }).expect(400);
    expect(tenant).not.toHaveBeenCalled();
    expect(commands.processResendInboundEmail.execute).not.toHaveBeenCalled();
  });
  it("rejects unsigned Resend input when a verification secret is unavailable", async () => {
    await request(app.getHttpServer())
      .post("/webhooks/resend/inbound?tenantId=tenant-a")
      .send({ ...inbound, tenantId: "tenant-a" })
      .expect(401);
    expect(commands.processResendInboundEmail.execute).not.toHaveBeenCalled();
  });
});

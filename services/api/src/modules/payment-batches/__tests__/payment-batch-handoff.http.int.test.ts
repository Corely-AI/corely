import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import {
  PaymentBatchDetailSchema,
  PaymentBatchHandoffViewSchema,
  PaymentBatchPreviewSchema,
} from "@corely/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const database = process.env.PAYMENT_HANDOFF_TEST_DATABASE_URL;
const api = process.env.PAYMENT_HANDOFF_TEST_API_URL;

describe.skipIf(!database || !api)("native Finance handoff on the packaged local API", () => {
  let prisma: PrismaService;
  beforeAll(async () => {
    const db = new URL(database!);
    const endpoint = new URL(api!);
    if (
      db.hostname !== "127.0.0.1" ||
      db.pathname !== "/corely_952_test" ||
      endpoint.origin !== "http://127.0.0.1:3952"
    ) {
      throw new Error("Use only the disposable local #952 Docker stack");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => prisma?.$disconnect());

  it("creates a durable internal payment request and authorizes each role without mail or external storage", async () => {
    const http = request(api!);
    await http.get("/finance/payment-batch-handoff/settings").expect(401);
    const id = randomUUID();
    const tenant = await prisma.tenant.create({ data: { name: "Synthetic handoff", slug: id } });
    const tenantId = tenant.id;
    const entity = await prisma.legalEntity.create({
      data: {
        tenantId,
        kind: "COMPANY",
        legalName: "Synthetic handoff",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    const workspace = await prisma.workspace.create({
      data: {
        tenantId,
        legalEntityId: entity.id,
        name: "Synthetic handoff",
        onboardingStatus: "DONE",
      },
    });
    const workspaceId = workspace.id;
    await prisma.tenantAppInstall.create({
      data: { tenantId, appId: "purchasing", enabled: true, installedVersion: "1.0.0" },
    });
    await prisma.tenantFeatureOverride.create({
      data: { tenantId, featureKey: "app.purchasing.enabled", valueJson: "true" },
    });
    async function member(workspaceRole: "OWNER" | "MEMBER") {
      const { id: userId } = await prisma.user.create({
        data: {
          status: "ACTIVE",
          email: `${randomUUID()}@example.invalid`,
          passwordHash: "fixture-no-password-login",
        },
      });
      const { id: roleId } = await prisma.role.create({
        data: { tenantId, name: `Synthetic member ${userId}` },
      });
      await prisma.membership.create({ data: { tenantId, userId, roleId } });
      await prisma.workspaceMembership.create({
        data: { workspaceId, userId, role: workspaceRole },
      });
      await prisma.rolePermissionGrant.createMany({
        data: ["purchasing.read", "purchasing.write"].map((permissionKey) => ({
          tenantId,
          roleId,
          permissionKey,
          effect: "ALLOW",
        })),
      });
      return {
        userId,
        headers: { "x-tenant-id": tenantId, "x-workspace-id": workspaceId, "x-user-id": userId },
      };
    }
    const buyer = await member("OWNER");
    const reviewer = await member("MEMBER");
    const finance = await member("MEMBER");
    const settings = "/finance/payment-batch-handoff/settings";
    const empty = await http.get(settings).set(buyer.headers).expect(200);
    expect(empty.body).toEqual({ settings: null });
    await http.get(settings).set(reviewer.headers).expect(403);
    await http
      .put(settings)
      .set(buyer.headers)
      .send({
        reviewerId: reviewer.userId,
        alternateId: null,
        senderIds: [finance.userId],
        recipients: [],
        language: "en",
        template: "SUMMARY",
        sendingEnabled: false,
        requireOriginals: false,
      })
      .expect(200);
    const supplier = await prisma.party.create({
      data: {
        tenantId,
        kind: "ORGANIZATION",
        displayName: "Synthetic supplier",
        roles: { create: { tenantId, role: "SUPPLIER" } },
      },
    });
    const bill = await prisma.vendorBill.create({
      data: {
        tenantId,
        workspaceId,
        status: "APPROVED",
        supplierPartyId: supplier.id,
        currency: "EUR",
        subtotalCents: 5000,
        taxCents: 0,
        totalCents: 5000,
        dueCents: 5000,
        paidCents: 0,
      },
    });
    const source = { kind: "BILL", id: bill.id };
    const preview = await http
      .post("/finance/payment-batches/preview")
      .set(buyer.headers)
      .send({ sources: [source] })
      .expect(201);
    const [line] = PaymentBatchPreviewSchema.parse(preview.body).lines;
    expect(line.state).toBe("READY");
    const saved = await http
      .post("/finance/payment-batches")
      .set(buyer.headers)
      .set("x-idempotency-key", randomUUID())
      .send({ lines: [{ source, revision: line.revision }] })
      .expect(201);
    const { manifest } = PaymentBatchDetailSchema.parse(saved.body);
    const handoff = `/finance/payment-batch-handoff/${manifest.id}`;
    const command = (actor: { headers: Record<string, string> }, action: string) =>
      http
        .post(`${handoff}/decision`)
        .set(actor.headers)
        .send({ action, version: manifest.version });
    await command(buyer, "SUBMIT").expect(201);
    await command(buyer, "APPROVE").expect(403);
    await command(reviewer, "APPROVE").expect(201);
    await command(reviewer, "APPROVE").expect(201);
    const view = await http.get(handoff).set(finance.headers).expect(200);
    expect(PaymentBatchHandoffViewSchema.parse(view.body)).toMatchObject({
      review: { status: "APPROVED" },
      delivery: null,
    });
    const deliveryPreview = await http
      .get(`${handoff}/preview`)
      .set(finance.headers)
      .query({ version: manifest.version })
      .expect(200);
    expect(deliveryPreview.body).toMatchObject({ recipients: [], canSend: false });
    const notifications = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: "notifications.intent", correlationId: manifest.id },
    });
    expect(notifications).toHaveLength(1);
    expect(JSON.parse(notifications[0].payloadJson)).toMatchObject({
      recipientUserIds: [finance.userId],
      resource: { url: `/finance/payment-batches/${manifest.id}/handoff` },
    });
    expect((await prisma.vendorBill.findUniqueOrThrow({ where: { id: bill.id } })).dueCents).toBe(
      5000
    );
  });
});

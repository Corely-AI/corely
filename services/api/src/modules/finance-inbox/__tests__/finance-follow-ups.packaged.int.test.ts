import { randomUUID } from "node:crypto";
import { FINANCE_FOLLOW_UP_DUE, FinanceFollowUpListSchema } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JwtTokenService } from "../../identity/infrastructure/security/jwt.token-service";

const database = process.env.FINANCE_FOLLOW_UP_TEST_DATABASE_URL;
const api = process.env.FINANCE_FOLLOW_UP_TEST_API_URL;
const route = "/finance-inbox/follow-ups";

describe.skipIf(!database || !api)(
  "finance follow-ups on the packaged API",
  { timeout: 180_000 },
  () => {
    let prisma: PrismaService;

    beforeAll(async () => {
      const target = new URL(database!);
      if (
        target.host !== "127.0.0.1:6957" ||
        target.pathname !== "/corely_957_test" ||
        new URL(api!).origin !== "http://127.0.0.1:3957"
      ) {
        throw new Error("Use the disposable local follow-up API and database");
      }
      process.env.DATABASE_URL = database;
      prisma = new PrismaService();
      await prisma.$connect();
    });

    afterAll(async () => prisma?.$disconnect());

    it("uses the owner bill and current workspace membership before committing one delayed outbox job", async () => {
      const http = request(api!);
      await http.get("/health").expect(200);
      await http.get(route).expect(401);
      const tenant = await prisma.tenant.create({
        data: { name: "Synthetic follow-up test", slug: randomUUID() },
      });
      const tenantId = tenant.id;
      const entity = await prisma.legalEntity.create({
        data: {
          tenantId,
          kind: "COMPANY",
          legalName: "Synthetic follow-up test",
          countryCode: "DE",
          currency: "EUR",
        },
      });
      const workspace = (name: string) =>
        prisma.workspace.create({
          data: { tenantId, legalEntityId: entity.id, name, onboardingStatus: "DONE" },
        });
      const first = await workspace("Synthetic purchasing");
      const second = await workspace("Synthetic separate workspace");
      await prisma.tenantAppInstall.create({
        data: { tenantId, appId: "purchasing", enabled: true, installedVersion: "1.0.0" },
      });
      await prisma.tenantFeatureOverride.create({
        data: { tenantId, featureKey: "app.purchasing.enabled", valueJson: "true" },
      });
      const member = async (workspaceId: string, role: "OWNER" | "ACCOUNTANT") => {
        const email = `${randomUUID()}@example.invalid`;
        const { id: userId } = await prisma.user.create({
          data: { email, status: "ACTIVE", passwordHash: "fixture-no-password-login" },
        });
        const { id: roleId } = await prisma.role.create({
          data: { tenantId, name: `Synthetic ${userId}` },
        });
        await prisma.membership.create({ data: { tenantId, userId, roleId } });
        await prisma.workspaceMembership.create({ data: { workspaceId, userId, role } });
        await prisma.rolePermissionGrant.createMany({
          data: ["purchasing.read", "purchasing.write"].map((permissionKey) => ({
            tenantId,
            roleId,
            permissionKey,
            effect: "ALLOW",
          })),
        });
        const token = new JwtTokenService().generateAccessToken({
          tenantId,
          userId,
          email,
          roleIds: [roleId],
        });
        return {
          userId,
          headers: {
            authorization: `Bearer ${token}`,
            "x-tenant-id": tenantId,
            "x-workspace-id": workspaceId,
          },
        };
      };
      const owner = await member(first.id, "OWNER");
      const finance = await member(first.id, "ACCOUNTANT");
      const outsider = await member(second.id, "OWNER");
      const due = new Date("2026-03-07T00:00:00.000Z");
      const bill = await prisma.vendorBill.create({
        data: {
          tenantId,
          workspaceId: first.id,
          billNumber: "Synthetic bill overdue",
          currency: "EUR",
          status: "APPROVED",
          subtotalCents: 5000,
          taxCents: 0,
          totalCents: 5000,
          dueCents: 5000,
          paidCents: 0,
          dueDate: due,
          createdAt: due,
        },
      });
      const initial = FinanceFollowUpListSchema.parse(
        (await http.get(route).set(owner.headers).expect(200)).body
      );
      expect(initial.remindersActive).toBe(false);
      expect(initial.items[0]).toMatchObject({
        reference: { kind: "RECORD", source: "VENDOR_BILL", id: bill.id, purpose: "PAYMENT" },
        dueOn: "2026-03-07",
      });
      const settings = {
        ...initial.settings!,
        active: true,
        rules: {
          ...initial.settings!.rules,
          PAYMENT: { offsetDays: 0, recipientRole: "ACCOUNTANT", recipientUserId: finance.userId },
        },
      };
      await http.put(`${route}/settings`).set(finance.headers).send(settings).expect(403);
      await http.put(`${route}/settings`).set(owner.headers).send(settings).expect(200);
      const item = initial.items[0];
      const action = {
        action: "TRACK",
        reference: item.reference,
        version: item.version,
        sourceRevision: item.sourceRevision,
      };
      const key = randomUUID();
      const command = () =>
        http.post(`${route}/actions`).set(owner.headers).set("x-idempotency-key", key).send(action);
      const tracked = await command().expect(201);
      expect((await command().expect(201)).body).toEqual(tracked.body);
      await http
        .get(route)
        .set({ ...outsider.headers, "x-workspace-id": first.id })
        .expect(403);
      const other = FinanceFollowUpListSchema.parse(
        (await http.get(route).set(outsider.headers).expect(200)).body
      );
      expect(other.items).toEqual([]);
      expect(other.remindersActive).toBe(false);
      const events = await prisma.outboxEvent.findMany({
        where: { tenantId, eventType: FINANCE_FOLLOW_UP_DUE },
      });
      expect(events).toHaveLength(1);
      expect(JSON.parse(events[0].payloadJson)).toMatchObject({
        workspaceId: first.id,
        version: tracked.body.item.version,
      });
      expect(events[0].payloadJson).not.toContain(bill.billNumber);
    });
  }
);

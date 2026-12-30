import { randomUUID } from "node:crypto";
import {
  FINANCE_FOLLOW_UP_DUE,
  FinanceFollowUpListSchema,
  FinanceRuleOwnerEventType,
  ListFinanceRuleOutcomesSchema,
  type FinanceWorkspaceRule,
} from "@corely/contracts";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

const database = process.env.FINANCE_RULES_TEST_DATABASE_URL;
const api = process.env.FINANCE_RULES_TEST_API_URL;
const path = "/finance-inbox/workspace-rules";

describe.skipIf(!database || !api)("native finance workspace rules", { timeout: 180_000 }, () => {
  it("authorizes configuration, evaluates different workspaces and replays only the original owner action", async () => {
    const url = new URL(database!);
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== "6959" ||
      url.pathname !== "/corely" ||
      api !== "http://127.0.0.1:3959"
    ) {
      throw new Error("Use the disposable #959 API and database");
    }
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database;
    const prisma = new PrismaService();
    try {
      await prisma.$connect();
      const seeded = await prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: { name: "Synthetic finance rules", slug: randomUUID() },
        });
        const tenantId = tenant.id;
        const entity = await tx.legalEntity.create({
          data: {
            tenantId,
            kind: "COMPANY",
            legalName: "Synthetic purchasing",
            countryCode: "DE",
            currency: "EUR",
          },
        });
        const workspace = (name: string) =>
          tx.workspace.create({
            data: { tenantId, legalEntityId: entity.id, name, onboardingStatus: "DONE" },
          });
        const first = await workspace("Synthetic draft policy");
        const second = await workspace("Synthetic eligibility policy");
        await tx.tenantAppInstall.create({
          data: { tenantId, appId: "purchasing", enabled: true, installedVersion: "1.0.0" },
        });
        await tx.tenantFeatureOverride.create({
          data: { tenantId, featureKey: "app.purchasing.enabled", valueJson: "true" },
        });
        const role = await tx.role.create({
          data: { tenantId, name: "Synthetic purchasing role" },
        });
        await tx.rolePermissionGrant.createMany({
          data: ["purchasing.read", "purchasing.write"].map((permissionKey) => ({
            tenantId,
            roleId: role.id,
            permissionKey,
            effect: "ALLOW",
          })),
        });
        const member = async (workspaceIds: string[], roleName: "OWNER" | "MEMBER") => {
          const user = await tx.user.create({
            data: {
              status: "ACTIVE",
              email: `${randomUUID()}@example.invalid`,
              passwordHash: "fixture-no-password-login",
            },
          });
          await tx.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
          await tx.workspaceMembership.createMany({
            data: workspaceIds.map((workspaceId) => ({
              workspaceId,
              userId: user.id,
              role: roleName,
            })),
          });
          return user.id;
        };
        const manager = await member([first.id, second.id], "OWNER");
        const restricted = await member([first.id], "MEMBER");
        const reviewer = await member([first.id, second.id], "MEMBER");
        const party = await tx.party.create({
          data: {
            tenantId,
            kind: "ORGANIZATION",
            displayName: "Synthetic rail supplier",
            roles: { create: { tenantId, role: "SUPPLIER" } },
          },
        });
        return {
          tenantId,
          first: first.id,
          second: second.id,
          manager,
          restricted,
          reviewer,
          supplier: party.id,
        };
      });
      const http = request(api!);
      const headers = (id: string, userId = seeded.manager) => ({
        "x-tenant-id": seeded.tenantId,
        "x-workspace-id": id,
        "x-user-id": userId,
      });
      await http.get(path).set(headers(seeded.first, seeded.restricted)).expect(403);
      await http.get(path).set(headers(seeded.second, seeded.restricted)).expect(403);
      await http
        .get(path)
        .set(headers(seeded.first))
        .expect(200, { enabled: false, version: 0, rules: [], updatedAt: null });

      const rule: FinanceWorkspaceRule = {
        id: randomUUID(),
        name: "Rail drafts",
        enabled: true,
        condition: {
          documentKind: "VENDOR_BILL",
          payer: "SUPPLIER_UNPAID",
          supplierPartyId: seeded.supplier,
        },
        onApproval: "PREPARE_DRAFT",
        followUps: [],
      };
      const secondRule: FinanceWorkspaceRule = {
        ...rule,
        id: randomUUID(),
        name: "Rail payment requests",
        onApproval: "REQUEST_ELIGIBLE",
        followUps: ["OVERDUE_REVIEW"],
      };
      await http
        .put(path)
        .set(headers(seeded.first))
        .send({ enabled: true, expectedVersion: 0, rules: [rule] })
        .expect(200);
      await http
        .put(path)
        .set(headers(seeded.second))
        .send({ enabled: true, expectedVersion: 0, rules: [secondRule] })
        .expect(200);
      await http
        .put(path)
        .set(headers(seeded.first))
        .send({ enabled: false, expectedVersion: 0, rules: [rule] })
        .expect(409);

      const preview = (workspaceId: string, body: object) =>
        http.post(`${path}/preview`).set(headers(workspaceId)).send(body);
      expect(
        (await preview(seeded.first, { sample: rule.condition }).expect(201)).body
      ).toMatchObject({ onApproval: "PREPARE_DRAFT", matches: [{ name: rule.name }] });
      expect(
        (await preview(seeded.second, { sample: rule.condition }).expect(201)).body
      ).toMatchObject({ onApproval: "REQUEST_ELIGIBLE", matches: [{ name: secondRule.name }] });
      expect(
        (
          await preview(seeded.first, {
            sample: rule.condition,
            draft: { enabled: true, expectedVersion: 1, rules: [rule, secondRule] },
          }).expect(201)
        ).body
      ).toMatchObject({ decision: "MANUAL", reason: "MULTIPLE_MATCHES" });
      expect(
        (
          await preview(seeded.first, { sample: { ...rule.condition, payer: "UNKNOWN" } }).expect(
            201
          )
        ).body
      ).toMatchObject({ reason: "PAYER_REQUIRES_REVIEW" });
      await http.get(`${path}/outcomes`).set(headers(seeded.first)).expect(200, { items: [] });

      const draft = (workspaceId: string, amount: number) =>
        prisma.vendorBill.create({
          data: {
            tenantId: seeded.tenantId,
            workspaceId,
            supplierPartyId: seeded.supplier,
            billNumber: randomUUID(),
            billDate: new Date("2026-03-20"),
            dueDate: new Date("2026-04-20"),
            currency: "EUR",
            subtotalCents: amount,
            taxCents: 0,
            totalCents: amount,
            paidCents: 0,
            dueCents: amount,
            lines: {
              create: { description: "Synthetic rail invoice", quantity: 1, unitCostCents: amount },
            },
          },
        });
      const approve = (workspaceId: string, billId: string) =>
        http
          .post(`/purchasing/vendor-bills/${billId}/approve`)
          .set(headers(workspaceId))
          .expect(201);
      const drain = () =>
        http.post("/internal/background/outbox/run").send({ limit: 50 }).expect(201);
      const firstBill = await draft(seeded.first, 4000);
      const secondBill = await draft(seeded.second, 7300);
      const staleBill = await draft(seeded.first, 8800);
      await approve(seeded.first, firstBill.id);
      await approve(seeded.second, secondBill.id);
      await approve(seeded.first, staleBill.id);
      await prisma.vendorBill.update({
        where: { id: staleBill.id },
        data: { status: "VOID", updatedAt: new Date("2026-01-01T00:00:00Z") },
      });
      await drain();

      const list = async (workspaceId: string) =>
        ListFinanceRuleOutcomesSchema.parse(
          (await http.get(`${path}/outcomes`).set(headers(workspaceId)).expect(200)).body
        ).items;
      const firstOutcomes = await list(seeded.first);
      expect(firstOutcomes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: { kind: "BILL", id: firstBill.id },
            status: "SUCCEEDED",
            action: "PREPARE_DRAFT",
            batchId: expect.any(String),
            attempts: 1,
          }),
          expect.objectContaining({
            source: { kind: "BILL", id: staleBill.id },
            status: "SKIPPED",
            reason: "SOURCE_CHANGED",
          }),
        ])
      );
      expect(await list(seeded.second)).toEqual([
        expect.objectContaining({
          source: { kind: "BILL", id: secondBill.id },
          status: "SUCCEEDED",
          action: "REQUEST_ELIGIBLE",
          batchId: null,
        }),
      ]);

      const sourceEvent = (
        await prisma.outboxEvent.findMany({
          where: { tenantId: seeded.tenantId, eventType: FinanceRuleOwnerEventType },
        })
      ).find(({ payloadJson }) => JSON.parse(payloadJson).source.id === firstBill.id);
      expect(sourceEvent).toBeDefined();
      await prisma.outboxEvent.create({
        data: {
          tenantId: seeded.tenantId,
          eventType: FinanceRuleOwnerEventType,
          payloadJson: sourceEvent!.payloadJson,
        },
      });
      await drain();
      expect(await list(seeded.first)).toEqual(firstOutcomes);

      const heldBill = await draft(seeded.first, 6400);
      const duplicate = await draft(seeded.first, 6400);
      await approve(seeded.first, heldBill.id);
      await prisma.vendorBill.update({ where: { id: duplicate.id }, data: { status: "APPROVED" } });
      await drain();
      const failed = (await list(seeded.first)).find(({ source }) => source.id === heldBill.id);
      expect(failed).toMatchObject({
        status: "FAILED",
        reason: "HELD",
        batchId: null,
        attempts: 1,
      });
      const retryPath = `${path}/outcomes/${failed!.id}/retry`;
      await http.post(retryPath).set(headers(seeded.second)).expect(404);
      await http.post(retryPath).set(headers(seeded.first, seeded.restricted)).expect(403);
      await prisma.vendorBill.update({ where: { id: duplicate.id }, data: { status: "VOID" } });
      const recovered = (await http.post(retryPath).set(headers(seeded.first)).expect(201)).body;
      expect(recovered).toMatchObject({
        status: "SUCCEEDED",
        batchId: expect.any(String),
        attempts: 2,
      });
      await http.post(retryPath).set(headers(seeded.first)).expect(201, recovered);
      const afterRecovery = await list(seeded.first);

      await http
        .put(path)
        .set(headers(seeded.first))
        .send({ enabled: false, expectedVersion: 1, rules: [rule] })
        .expect(200);
      const pausedBill = await draft(seeded.first, 9900);
      await approve(seeded.first, pausedBill.id);
      await drain();
      expect(await list(seeded.first)).toEqual(afterRecovery);

      const reviewerPolicy = (
        await http
          .post("/approvals/policies")
          .set(headers(seeded.first))
          .send({
            key: `synthetic-fixture-${randomUUID()}`,
            name: "Synthetic payable review",
            steps: [{ name: "Review", assigneeUserId: seeded.reviewer }],
          })
          .expect(201)
      ).body;
      const followUps = "/finance-inbox/follow-ups";
      // Local noon makes today's scheduled 09:00 reminder due at any UTC test time.
      const offsetFromUtc = 12 - new Date().getUTCHours();
      const timeZone =
        offsetFromUtc === 0
          ? "UTC"
          : `Etc/GMT${offsetFromUtc < 0 ? "+" : "-"}${Math.abs(offsetFromUtc)}`;
      const trackReview = async (workspaceId: string, amount: number) => {
        const auth = headers(workspaceId);
        await http
          .patch("/purchasing/vendor-bill-review-route")
          .set(auth)
          .send({ policyId: reviewerPolicy.id })
          .expect(200);
        const pending = await draft(workspaceId, amount);
        await http
          .post(`/purchasing/vendor-bills/${pending.id}/review`)
          .set(auth)
          .set("x-idempotency-key", randomUUID())
          .send({ action: "SUBMIT", billRevision: pending.updatedAt.toISOString() })
          .expect(201);
        const initial = FinanceFollowUpListSchema.parse(
          (await http.get(followUps).set(auth).expect(200)).body
        );
        const settings = initial.settings!;
        await http
          .put(`${followUps}/settings`)
          .set(auth)
          .send({
            ...settings,
            active: true,
            timeZone,
            maximumAttempts: 1,
            rules: {
              ...settings.rules,
              REVIEW: { offsetDays: 0, recipientUserId: seeded.reviewer, recipientRole: "MEMBER" },
            },
          })
          .expect(200);
        const configured = FinanceFollowUpListSchema.parse(
          (await http.get(followUps).set(auth).expect(200)).body
        );
        const item = configured.items.find(
          ({ reference }) => reference.kind === "RECORD" && reference.id === pending.id
        );
        expect(item).toBeDefined();
        await http
          .post(`${followUps}/actions`)
          .set(auth)
          .set("x-idempotency-key", randomUUID())
          .send({
            action: "TRACK",
            reference: item!.reference,
            version: item!.version,
            sourceRevision: item!.sourceRevision,
          })
          .expect(201);
        return pending.id;
      };
      const pausedReview = await trackReview(seeded.first, 11000);
      const matchedReview = await trackReview(seeded.second, 12000);
      const dueWhere = { tenantId: seeded.tenantId, eventType: FINANCE_FOLLOW_UP_DUE };
      const dueEvents = await prisma.outboxEvent.findMany({
        where: dueWhere,
      });
      expect(dueEvents).toHaveLength(2);
      const waitForDelivery = (count: number) =>
        vi.waitFor(
          async () => {
            const sent = await prisma.outboxEvent.count({ where: { ...dueWhere, status: "SENT" } });
            expect(sent).toBe(count);
          },
          { timeout: 15_000 }
        );
      await drain();
      await waitForDelivery(2);
      await prisma.outboxEvent.createMany({
        data: dueEvents.map(({ tenantId, eventType, payloadJson }) => ({
          tenantId,
          eventType,
          payloadJson,
        })),
      });
      await drain();
      await waitForDelivery(4);
      const notices = await prisma.notification.findMany({
        where: { tenantId: seeded.tenantId, type: "finance.follow-up" },
        include: { recipients: true },
      });
      expect(notices).toHaveLength(2);
      expect(notices.find(({ workspaceId }) => workspaceId === seeded.first)?.title).toBe(
        "A finance item needs attention"
      );
      expect(notices.find(({ workspaceId }) => workspaceId === seeded.second)?.title).toBe(
        "A finance review is overdue"
      );
      for (const notice of notices) {
        expect(notice.dedupeKey).toMatch(/^finance\.follow-up:/);
        expect(notice.recipients.map(({ userId }) => userId)).toEqual([seeded.reviewer]);
      }
      expect(
        (await list(seeded.first)).find(({ source }) => source.id === pausedReview)
      ).toBeUndefined();
      expect(
        (await list(seeded.second)).filter(({ source }) => source.id === matchedReview)
      ).toEqual([
        expect.objectContaining({ action: "REMIND_REVIEWER", status: "SUCCEEDED", attempts: 1 }),
      ]);

      expect(
        await prisma.auditLog.count({
          where: { tenantId: seeded.tenantId, action: "finance.workspace-rules.saved" },
        })
      ).toBe(3);
    } finally {
      await prisma.$disconnect();
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

import { randomUUID } from "node:crypto";
import {
  FINANCE_FOLLOW_UP_DUE,
  FinanceFollowUpListSchema,
  FinanceRuleOwnerEventType,
  FinanceRuleOwnerEventSchema,
  ListFinanceRuleOutcomesSchema,
  type FinanceWorkspaceRule,
} from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService } from "@corely/data";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { ExpenseClaimRecord } from "../../expenses/domain/claims/expense-claim";
import { ExtExpenseClaimRepository } from "../../expenses/infrastructure/claims/ext-expense-claim-repository";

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
        const apps = ["purchasing", "people", "expenses"];
        await tx.tenantAppInstall.createMany({
          data: apps.map((appId) => ({
            tenantId,
            appId,
            enabled: true,
            installedVersion: "1.0.0",
          })),
        });
        await tx.tenantFeatureOverride.createMany({
          data: apps.map((appId) => ({
            tenantId,
            featureKey: `app.${appId}.enabled`,
            valueJson: "true",
          })),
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
        const member = async (
          workspaceIds: string[],
          roleName: "OWNER" | "MEMBER",
          roleId = role.id
        ) => {
          const user = await tx.user.create({
            data: {
              status: "ACTIVE",
              email: `${randomUUID()}@example.invalid`,
              passwordHash: "fixture-no-password-login",
            },
          });
          await tx.membership.create({ data: { tenantId, userId: user.id, roleId } });
          await tx.workspaceMembership.createMany({
            data: workspaceIds.map((workspaceId) => ({
              workspaceId,
              userId: user.id,
              role: roleName,
            })),
          });
          return user.id;
        };
        const claimRole = async (name: string, permissions: string[]) => {
          const own = await tx.role.create({ data: { tenantId, name } });
          await tx.rolePermissionGrant.createMany({
            data: permissions.map((permissionKey) => ({
              tenantId,
              roleId: own.id,
              permissionKey,
              effect: "ALLOW",
            })),
          });
          return own.id;
        };
        const managerRole = await claimRole("Synthetic finance manager", [
          "purchasing.read",
          "purchasing.write",
          "expenses.claims.bookkeeping",
        ]);
        const claimReviewerRole = await claimRole("Synthetic claim reviewer", [
          "expenses.claims.review",
        ]);
        const manager = await member([first.id, second.id], "OWNER", managerRole);
        const restricted = await member([first.id], "MEMBER");
        const reviewer = await member([first.id, second.id], "MEMBER");
        const claimReviewer = await member([first.id], "MEMBER", claimReviewerRole);
        const claimant = await member([first.id], "MEMBER");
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
          claimReviewer,
          claimant,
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

      const ownerAuth = headers(seeded.first);
      const scope = { tenantId: seeded.tenantId, workspaceId: seeded.first };
      const claimRule: FinanceWorkspaceRule = {
        id: randomUUID(),
        name: "Rail claim eligibility and settlement",
        enabled: true,
        condition: { documentKind: "CLAIM", payer: "PERSONAL_PAID", category: "travel" },
        onApproval: "REQUEST_ELIGIBLE",
        followUps: ["SETTLEMENT"],
      };
      const supplierRule: FinanceWorkspaceRule = {
        ...rule,
        onApproval: "MANUAL",
        followUps: ["SETTLEMENT", "SUPPLIER_CREDIT"],
      };
      await http
        .put(path)
        .set(ownerAuth)
        .send({ enabled: true, expectedVersion: 2, rules: [claimRule, supplierRule] })
        .expect(200);
      await http
        .put("/finance/payment-batch-handoff/settings")
        .set(ownerAuth)
        .send({
          reviewerId: seeded.reviewer,
          alternateId: null,
          senderIds: [seeded.manager, seeded.claimReviewer, seeded.restricted],
          recipients: [],
          language: "de",
          template: "SUMMARY",
          sendingEnabled: false,
          requireOriginals: false,
        })
        .expect(200);
      await prisma.workspaceMembership.deleteMany({
        where: { workspaceId: seeded.first, userId: seeded.restricted },
      });

      const claimId = randomUUID();
      const now = new Date().toISOString();
      const facts: ExpenseClaimRecord["submissions"][number]["facts"] = {
        merchant: "Synthetic rail operator",
        expenseDate: "2026-03-20",
        amountCents: 5200,
        currency: "EUR",
        category: "travel",
        purpose: "Synthetic rail itinerary",
        allocation: [],
        missingReceiptReason: null,
      };
      const claim: ExpenseClaimRecord = {
        id: claimId,
        claimantUserId: seeded.claimant,
        staffId: "synthetic-traveller",
        employeeName: "Synthetic traveller",
        status: "SUBMITTED",
        version: 2,
        draft: { ...facts, paidPersonally: true, overLimitReason: null },
        receipts: [],
        submissions: [
          {
            number: 1,
            version: 2,
            submittedAt: now,
            facts,
            allocationLabels: [],
            receipts: [],
            exceptions: [],
          },
        ],
        history: [
          {
            action: "SUBMIT",
            version: 2,
            at: now,
            note: null,
            actorName: null,
            acceptedExceptions: [],
          },
        ],
        approval: { policyId: reviewerPolicy.id, reviewerUserId: seeded.claimReviewer },
        reimbursements: [],
        exportedLines: [],
        createdAt: now,
        updatedAt: now,
      };
      const claims = new ExtExpenseClaimRepository(prisma, new PrismaExtKvAdapter(prisma));
      await claims.transaction(scope, (tx) => claims.save(scope, claim, tx));
      const payeeReviewPath = `/expense-claims/${claimId}/decision`;
      await http
        .post(payeeReviewPath)
        .set(headers(seeded.first, seeded.reviewer))
        .set("x-idempotency-key", randomUUID())
        .send({ decision: "APPROVE", version: 2 })
        .expect(403);
      const approvalKey = randomUUID();
      const approveClaim = () =>
        http
          .post(payeeReviewPath)
          .set(headers(seeded.first, seeded.claimReviewer))
          .set("x-idempotency-key", approvalKey)
          .send({ decision: "APPROVE", version: 2 })
          .expect(201);
      const approved = (await approveClaim()).body;
      expect(approved).toMatchObject({ status: "APPROVED", version: 3 });
      expect((await approveClaim()).body).toEqual(approved);
      await drain();
      const claimApproval = (await list(seeded.first)).find(
        ({ source, event }) => source.id === claimId && event === "APPROVED"
      );
      expect(claimApproval).toMatchObject({
        action: "REQUEST_ELIGIBLE",
        status: "SUCCEEDED",
        attempts: 1,
      });
      expect((await list(seeded.second)).some(({ source }) => source.id === claimId)).toBe(false);

      const reimburseKey = randomUUID();
      const reimburse = () =>
        http
          .post(`/expense-claims/${claimId}/reimbursements`)
          .set(ownerAuth)
          .set("x-idempotency-key", reimburseKey)
          .send({
            version: 3,
            amountCents: 5200,
            paidOn: "2026-03-21",
            reference: "Synthetic reimbursement",
          })
          .expect(201);
      const reimbursed = (await reimburse()).body;
      expect(reimbursed.bookkeeping).toMatchObject({
        reimbursementState: "PAID",
        outstandingCents: 0,
      });
      expect((await reimburse()).body).toEqual(reimbursed);

      await http
        .patch("/purchasing/vendor-bill-review-route")
        .set(ownerAuth)
        .send({ policyId: null })
        .expect(200);
      const topUp = await draft(seeded.first, 15000);
      const billPath = `/purchasing/vendor-bills/${topUp.id}`;
      await http
        .put(`${billPath}/purpose`)
        .set(ownerAuth)
        .send({
          purpose: "BALANCE_TOP_UP",
          sourceReference: "Synthetic rail balance top-up",
          supportingEvidence: "Synthetic owner evidence",
          expectedVersion: 0,
          commandId: randomUUID(),
        })
        .expect(200);
      await approve(seeded.first, topUp.id);
      const paymentKey = randomUUID();
      const recordPayment = () =>
        http
          .post(`${billPath}/payments`)
          .set(ownerAuth)
          .set("x-idempotency-key", paymentKey)
          .send({
            amountCents: 15000,
            currency: "EUR",
            paymentDate: "2026-03-22",
            method: "CASH",
            reference: "Synthetic cash confirmation",
            confirmedExternally: true,
          })
          .expect(201);
      const payment = (await recordPayment()).body;
      expect(payment.vendorBill).toMatchObject({ status: "PAID" });
      expect((await recordPayment()).body).toEqual(payment);

      const creditInput = {
        action: "RECORD",
        creditDate: "2026-03-23",
        amountMinor: 7500,
        amountScale: 2,
        currency: "EUR",
        externalReference: "Synthetic supplier credit",
        supportingEvidence: "Synthetic supplier statement",
        expectedVersion: 1,
        commandId: randomUUID(),
      };
      const recordCredit = () =>
        http.post(`${billPath}/supplier-credits`).set(ownerAuth).send(creditInput).expect(201);
      const credit = (await recordCredit()).body;
      expect(credit).toMatchObject({ creditStatus: "PARTIAL", paidMinor: 15000 });
      expect((await recordCredit()).body).toEqual(credit);
      const reversed = (
        await http
          .post(`${billPath}/supplier-credits`)
          .set(ownerAuth)
          .send({
            ...creditInput,
            externalReference: "Synthetic duplicate statement reversal",
            expectedVersion: 2,
            commandId: randomUUID(),
          })
          .expect(201)
      ).body;
      await http
        .post(`${billPath}/supplier-credits`)
        .set(ownerAuth)
        .send({
          action: "REVERSE",
          creditId: reversed.credits[1].id,
          expectedVersion: 3,
          commandId: randomUUID(),
          reason: "Synthetic unusable evidence",
        })
        .expect(201);

      const ownerEvents = (
        await prisma.outboxEvent.findMany({
          where: { tenantId: seeded.tenantId, eventType: FinanceRuleOwnerEventType },
        })
      )
        .map((job) => ({
          job,
          fact: FinanceRuleOwnerEventSchema.parse(JSON.parse(job.payloadJson)),
        }))
        .filter(({ fact }) => [claimId, topUp.id].includes(fact.source.id));
      expect(ownerEvents.map(({ fact }) => fact.event).sort()).toEqual([
        "APPROVED",
        "APPROVED",
        "CREDIT_RECORDED",
        "CREDIT_RECORDED",
        "SETTLEMENT_RECORDED",
        "SETTLEMENT_RECORDED",
      ]);
      const claimSettlement = ownerEvents.find(
        ({ fact }) => fact.source.id === claimId && fact.event === "SETTLEMENT_RECORDED"
      )!;
      const agedSettlement = { ...claimSettlement.fact, revision: String(approved.version) };
      await prisma.outboxEvent.create({
        data: {
          tenantId: seeded.tenantId,
          eventType: FinanceRuleOwnerEventType,
          payloadJson: JSON.stringify(agedSettlement),
        },
      });
      await drain();
      const ownerOutcomes = (await list(seeded.first)).filter(({ source }) =>
        [claimId, topUp.id].includes(source.id)
      );
      expect(ownerOutcomes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: { kind: "CLAIM", id: claimId },
            action: "SETTLEMENT_FOLLOW_UP",
            status: "SUCCEEDED",
          }),
          expect.objectContaining({
            source: { kind: "CLAIM", id: claimId },
            event: "SETTLEMENT_RECORDED",
            status: "SKIPPED",
            reason: "SOURCE_CHANGED",
          }),
          expect.objectContaining({
            source: { kind: "BILL", id: topUp.id },
            action: "SETTLEMENT_FOLLOW_UP",
            status: "SUCCEEDED",
          }),
          expect.objectContaining({
            source: { kind: "BILL", id: topUp.id },
            action: "CREDIT_FOLLOW_UP",
            status: "SUCCEEDED",
          }),
          expect.objectContaining({
            source: { kind: "BILL", id: topUp.id },
            event: "CREDIT_RECORDED",
            status: "SKIPPED",
            reason: "SOURCE_CHANGED",
          }),
        ])
      );

      await prisma.outboxEvent.createMany({
        data: ownerEvents.map(({ job: { tenantId, eventType, payloadJson } }) => ({
          tenantId,
          eventType,
          payloadJson,
        })),
      });
      await drain();
      await drain();
      expect(
        (await list(seeded.first)).filter(({ source }) => [claimId, topUp.id].includes(source.id))
      ).toEqual(ownerOutcomes);
      const financeNotices = await prisma.notification.findMany({
        where: { tenantId: seeded.tenantId, type: { startsWith: "finance.workspace-rule." } },
        include: { recipients: true },
      });
      expect(financeNotices.map(({ title }) => title).sort()).toEqual([
        "Eine Lieferantengutschrift wurde erfasst",
        "Eine Zahlung wurde erfasst",
        "Eine Zahlung wurde erfasst",
      ]);
      for (const notice of financeNotices) {
        expect(notice.workspaceId).toBe(seeded.first);
        expect(notice.recipients.map(({ userId }) => userId)).toEqual([seeded.manager]);
      }
    } finally {
      await prisma.$disconnect();
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

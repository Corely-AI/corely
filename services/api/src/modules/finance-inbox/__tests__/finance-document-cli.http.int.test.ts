import { createHash, randomUUID } from "node:crypto";
import { FinanceDocumentRoutingPreviewSchema, type FinanceDocumentFields } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const database = process.env.FINANCE_CLI_TEST_DATABASE_URL;
const api = process.env.FINANCE_CLI_TEST_API_URL;
const createdAt = new Date("2026-03-20T14:00:00Z");
describe.skipIf(!database || !api)(
  "finance document CLI HTTP boundaries",
  { timeout: 180_000 },
  () => {
    let prisma: PrismaService;
    let previousDatabase: string | undefined;
    beforeAll(async () => {
      const db = new URL(database!);
      const origin = new URL(api!);
      if (
        db.hostname !== "127.0.0.1" ||
        db.port !== "6961" ||
        db.pathname !== "/corely" ||
        origin.origin !== "http://127.0.0.1:3961"
      ) {
        throw new Error("Use the disposable #961 API and database");
      }
      previousDatabase = process.env.DATABASE_URL;
      process.env.DATABASE_URL = database;
      prisma = new PrismaService();
      await prisma.$connect();
    });
    afterAll(async () => {
      await prisma?.$disconnect();
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
    });

    async function seedTenant(apps: string[], countryCode: string, currency: string) {
      return prisma.$transaction(async (tx) => {
        const suffix = randomUUID();
        const tenant = await tx.tenant.create({
          data: { name: "Synthetic routing", slug: suffix },
        });
        const tenantId = tenant.id;
        const entity = await tx.legalEntity.create({
          data: {
            tenantId,
            kind: "COMPANY",
            legalName: "Synthetic routing",
            countryCode,
            currency,
          },
        });
        const workspace = await tx.workspace.create({
          data: {
            tenantId,
            legalEntityId: entity.id,
            name: "Synthetic workspace",
            onboardingStatus: "DONE",
          },
        });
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
        return { tenantId, workspaceId: workspace.id, legalEntityId: entity.id };
      });
    }

    async function member(
      { tenantId, workspaceId }: { tenantId: string; workspaceId: string },
      permissions: string[],
      workspaceRole: "OWNER" | "MEMBER" = "MEMBER"
    ) {
      return prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            status: "ACTIVE",
            email: `${randomUUID()}@example.invalid`,
            passwordHash: "fixture-no-password-login",
          },
        });
        const role = await tx.role.create({
          data: { tenantId, name: `Synthetic operator ${user.id}` },
        });
        await tx.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
        await tx.workspaceMembership.create({
          data: { workspaceId, userId: user.id, role: workspaceRole },
        });
        await tx.rolePermissionGrant.createMany({
          data: permissions.map((permissionKey) => ({
            tenantId,
            roleId: role.id,
            permissionKey,
            effect: "ALLOW",
          })),
        });
        return { "x-tenant-id": tenantId, "x-workspace-id": workspaceId, "x-user-id": user.id };
      });
    }

    async function addReceipt(
      scope: { tenantId: string; workspaceId: string },
      userId: string | null
    ) {
      const id = "email-receipt-cli-" + randomUUID();
      await prisma.extKv.create({
        data: {
          tenantId: scope.tenantId,
          moduleId: "expenses.receipt-email",
          scope: "drafts:" + scope.workspaceId,
          key: id,
          value: {
            id,
            filename: "synthetic.pdf",
            merchant: "Synthetic canteen",
            expenseDate: "2026-03-20",
            amountCents: 6800,
            currency: "EUR",
            category: "MEALS_CLIENT_ENTERTAINMENT",
            receivedAt: createdAt.toISOString(),
            claimantUserId: userId,
            submittedExpenseId: null,
          },
        },
      });
      const sha = createHash("sha256").update("%PDF-1.7\n").digest("hex");
      await prisma.document.create({
        data: {
          id: EXPENSE_RECEIPT_DOCUMENT_PREFIX + id,
          tenantId: scope.tenantId,
          type: "UPLOAD",
          status: "READY",
          title: "synthetic.pdf",
          files: {
            create: {
              tenantId: scope.tenantId,
              kind: "ORIGINAL",
              storageProvider: "gcs",
              bucket: "synthetic",
              objectKey:
                "tenant/" +
                scope.tenantId +
                "/workspaces/" +
                scope.workspaceId +
                "/receipt-originals/" +
                id +
                "/" +
                sha,
              contentType: "application/pdf",
              sizeBytes: 9,
              isPublic: false,
            },
          },
        },
      });
      return id;
    }

    it("validates the claimed payer and submits a company-paid meal exactly once", async () => {
      const http = request(api!);
      const mixed = await seedTenant(["expenses", "purchasing", "people"], "DE", "EUR");
      const expenseOnly = await seedTenant(["expenses"], "DE", "EUR");
      const operator = await member(
        mixed,
        [
          "expenses.read",
          "expenses.write",
          "purchasing.read",
          "purchasing.write",
          "expenses.claims.submit",
        ],
        "OWNER"
      );
      const reviewer = await member(mixed, ["expenses.read", "expenses.write"], "OWNER");
      const memberOnly = await member(expenseOnly, [
        "expenses.read",
        "expenses.write",
        "purchasing.read",
        "purchasing.write",
      ]);
      const scope = { ...mixed, userId: operator["x-user-id"] };
      const staffId = randomUUID();
      await prisma.extKv.create({
        data: {
          tenantId: mixed.tenantId,
          moduleId: "people",
          scope: "workspace:" + mixed.workspaceId + ":profiles",
          key: staffId,
          value: {
            id: staffId,
            displayName: "Synthetic member",
            workspaceId: mixed.workspaceId,
            accountId: scope.userId,
            version: 1,
            archivedAt: null,
            createdAt: createdAt.toISOString(),
            updatedAt: createdAt.toISOString(),
          },
        },
      });
      const firstId = await addReceipt(mixed, scope.userId);
      const secondId = await addReceipt(mixed, null);
      const otherId = await addReceipt(expenseOnly, memberOnly["x-user-id"]);
      const path = (id: string) => "/finance-inbox/documents/cli/RECEIPT_DRAFT/" + id;
      const upload = "/purchasing/vendor-bills/cli-upload";
      await http.get(path(firstId) + "/routing").expect(401);
      await http
        .get(path(firstId) + "/routing")
        .set("Authorization", "Bearer " + "0".repeat(43))
        .expect(404);
      await http
        .get(path(firstId) + "/routing")
        .set(memberOnly)
        .expect(404);
      await http
        .get(upload + "/" + "f".repeat(64))
        .set(memberOnly)
        .expect(403);
      await http
        .post(upload)
        .set(operator)
        .attach("file", Buffer.from("invalid"), "synthetic.pdf")
        .expect(400);
      const preview = async (id: string, headers = operator) =>
        FinanceDocumentRoutingPreviewSchema.parse(
          (
            await http
              .get(path(id) + "/routing")
              .set(headers)
              .expect(200)
          ).body
        );
      const fields: FinanceDocumentFields = {
        merchant: "Synthetic canteen",
        expenseDate: "2026-03-20",
        amountCents: 6800,
        currency: "EUR",
        category: "MEALS_CLIENT_ENTERTAINMENT",
        supplierPartyId: null,
      };
      const other = await preview(otherId, memberOnly);
      expect(other.availableRoutes).not.toContain("PERSONAL_PAID");
      await http
        .post(path(otherId) + "/routing")
        .set(memberOnly)
        .send({
          revision: other.revision,
          idempotencyKey: "hold-with-purpose",
          payer: "UNKNOWN",
          fields,
          details: { businessPurpose: "Synthetic meeting" },
        })
        .expect(400);
      await http
        .post(path(otherId) + "/routing")
        .set(memberOnly)
        .send({ revision: other.revision, idempotencyKey: "hold", payer: "UNKNOWN", fields })
        .expect(201, { payer: "UNKNOWN", state: "HELD", target: null });
      await http
        .post(path(otherId) + "/submit")
        .set(memberOnly)
        .send({ revision: (await preview(otherId, memberOnly)).revision, idempotencyKey: "hold" })
        .expect(409);
      const first = await preview(firstId);
      const command = (id: string, data: object) =>
        http
          .post(path(id) + "/routing")
          .set(operator)
          .send(data);
      const personal = {
        revision: first.revision,
        idempotencyKey: "personal",
        payer: "PERSONAL_PAID",
        fields,
      };
      await command(firstId, { ...personal, details: { claimantUserId: randomUUID() } }).expect(
        403
      );
      const claimResponse = await command(firstId, {
        ...personal,
        details: { claimantUserId: scope.userId, businessPurpose: "Synthetic client lunch" },
      }).expect(201);
      expect(claimResponse.body.target.kind).toBe("CLAIM");
      const claim = await http
        .get("/expense-claims/" + claimResponse.body.target.id)
        .set(operator)
        .expect(200);
      expect(claim.body).toMatchObject({
        status: "DRAFT",
        draft: { purpose: "Synthetic client lunch", paidPersonally: true },
      });

      const company = await preview(secondId);
      await prisma.extKv.create({
        data: {
          tenantId: mixed.tenantId,
          moduleId: "expenses.claims",
          scope: `workspace:${mixed.workspaceId}:settings`,
          key: "review",
          value: {
            version: 1,
            defaultPolicyId: "fixture-policy",
            alternatePolicyId: null,
            thresholds: [],
            limits: [],
            requireMealParticipants: true,
            lastCommand: { key: "fixture", fingerprint: "fixture" },
          },
        },
      });
      const route = {
        revision: company.revision,
        idempotencyKey: "company",
        payer: "COMPANY_PAID",
        fields,
        details: { businessPurpose: "Synthetic discussion" },
      };
      await http
        .post("/finance-inbox/documents/RECEIPT_DRAFT/" + secondId + "/routing")
        .set(operator)
        .send(route)
        .expect(400);
      const routed = await command(secondId, route).expect(201);
      expect((await command(secondId, route).expect(201)).body).toEqual(routed.body);
      const target = routed.body.target;
      expect(target.kind).toBe("EXPENSE");
      const active = await preview(secondId);
      await command(secondId, {
        ...route,
        revision: active.revision,
        idempotencyKey: "empty-details",
        fields: active.suggested,
        details: {},
      }).expect(201, routed.body);
      const readExpense = () => prisma.expense.findUnique({ where: { id: target.id } });
      expect(await readExpense()).toMatchObject({
        status: "DRAFT",
        totalAmountCents: 6800,
        custom: { financeDocumentPurpose: "Synthetic discussion" },
      });
      const submit = (revision: string, key = "submit-company", headers = reviewer) =>
        http
          .post(path(secondId) + "/submit")
          .set(headers)
          .send({ revision, idempotencyKey: key });
      await submit(company.revision).expect(409);
      await submit((await preview(secondId)).revision).expect(400);
      const expensePath = "/expenses/" + target.id;
      const directSubmit = () =>
        http
          .post(expensePath + "/transition")
          .set(operator)
          .send({ to: "SUBMITTED" });
      await directSubmit().expect(400);

      const meal = { participants: "Synthetic participants", occasion: "Synthetic client lunch" };
      await http.patch(expensePath).set(operator).send({ deductibilityMeta: meal }).expect(200);
      await http.patch(expensePath).set(operator).send({ merchant: "Synthetic café" }).expect(200);
      await http.patch(expensePath).set(operator).send({ customFieldValues: {} }).expect(200);
      expect(await readExpense()).toMatchObject({
        merchantName: "Synthetic café",
        custom: { financeDocumentPurpose: "Synthetic discussion", deductibilityMeta: meal },
      });
      await http.patch(expensePath).set(operator).send({ currency: "ZZZ" }).expect(200);
      await submit((await preview(secondId)).revision).expect(400);
      await directSubmit().expect(400);
      await http.patch(expensePath).set(operator).send({ currency: "EUR" }).expect(200);

      const bill = await prisma.vendorBill.create({
        data: {
          tenantId: mixed.tenantId,
          workspaceId: mixed.workspaceId,
          status: "APPROVED",
          billDate: createdAt,
          currency: "EUR",
          subtotalCents: 6800,
          taxCents: 0,
          totalCents: 6800,
          paidCents: 0,
          dueCents: 6800,
          sourceFilename: "synthetic.pdf",
        },
      });
      const digest = createHash("sha256").update("%PDF-1.7\n").digest("hex");
      await prisma.document.create({
        data: {
          id: VENDOR_BILL_DOCUMENT_PREFIX + bill.id,
          tenantId: mixed.tenantId,
          type: "UPLOAD",
          status: "READY",
          files: {
            create: {
              tenantId: mixed.tenantId,
              kind: "ORIGINAL",
              storageProvider: "gcs",
              bucket: "synthetic",
              objectKey: `tenant/${mixed.tenantId}/workspaces/${mixed.workspaceId}/bill-originals/${bill.id}/${digest}`,
              contentType: "application/pdf",
              sizeBytes: 9,
              isPublic: false,
            },
          },
        },
      });
      const current = await preview(secondId);
      await submit(current.revision).expect(409);
      await directSubmit().expect(409);
      expect(await readExpense()).toMatchObject({ status: "DRAFT" });

      await prisma.vendorBill.update({ where: { id: bill.id }, data: { status: "DRAFT" } });
      await submit(current.revision).expect(201, {
        state: "SUBMITTED",
        target,
        payer: "COMPANY_PAID",
      });
      expect((await preview(secondId)).state).toBe("CORRECTION_REQUIRED");
      await submit(current.revision).expect(201, {
        state: "SUBMITTED",
        target,
        payer: "COMPANY_PAID",
      });
      await submit(company.revision).expect(409);
      await submit(current.revision, "new-key").expect(409);
      const billSafety = await http
        .get(`/purchasing/vendor-bills/${bill.id}/spend-safety`)
        .set(operator)
        .expect(200);
      expect(billSafety.body).toMatchObject({ status: "HELD", reasons: ["SAME_DOCUMENT"] });
      expect(await prisma.expense.count({ where: { tenantId: mixed.workspaceId } })).toBe(1);
      expect(await prisma.file.count({ where: { tenantId: mixed.tenantId } })).toBe(3);
    });
  }
);

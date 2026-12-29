import { randomUUID } from "node:crypto";
import { ssoHash, ssoSecret } from "../../identity/infrastructure/security/sso-crypto";
import { ListFinanceInboxOutputSchema } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const database = process.env.FINANCE_INBOX_TEST_DATABASE_URL;
const api = process.env.FINANCE_INBOX_TEST_API_URL;
const title = "finance inbox with actual authorization and PostgreSQL";
const createdAt = new Date("2026-03-20T14:00:00.000Z");

describe.skipIf(!database || !api)(title, { timeout: 180_000 }, () => {
  let prisma: PrismaService;
  let previousDatabase: string | undefined;

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !/^\/finance945_test(?:_\w+)?$/.test(url.pathname)
    ) {
      throw new Error("Provide a disposable local finance945_test database");
    }
    const origin = new URL(api!);
    if (!["127.0.0.1", "localhost"].includes(origin.hostname) || origin.protocol !== "http:") {
      throw new Error("Provide the API origin for the disposable local stack");
    }
    previousDatabase = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    if (previousDatabase === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabase;
    }
  });

  async function seedTenant(apps: string[], countryCode: string, currency: string) {
    return prisma.$transaction(async (tx) => {
      const suffix = randomUUID();
      const tenant = await tx.tenant.create({ data: { name: "Synthetic inbox", slug: suffix } });
      const tenantId = tenant.id;
      const entity = await tx.legalEntity.create({
        data: { tenantId, kind: "COMPANY", legalName: "Synthetic inbox", countryCode, currency },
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
        data: apps.map((appId) => ({ tenantId, appId, enabled: true, installedVersion: "1.0.0" })),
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

  async function receipt(
    scope: { tenantId: string; workspaceId: string },
    claimantUserId: string | null,
    label: string
  ) {
    const key = randomUUID();
    await prisma.extKv.create({
      data: {
        tenantId: scope.tenantId,
        moduleId: "expenses.receipt-email",
        scope: `drafts:${scope.workspaceId}`,
        key,
        value: {
          id: key,
          filename: `${label}.pdf`,
          merchant: label,
          receivedAt: createdAt.toISOString(),
          expenseDate: null,
          amountCents: 7400,
          currency: "EUR",
          category: null,
          claimantUserId,
          submittedExpenseId: null,
        },
        createdAt,
      },
    });
    return key;
  }

  it("isolates purchasing, personal receipts, team review, and cursors across actual requests", async () => {
    const http = request(api!);
    await http.get("/finance-inbox").expect(401);
    const purchases = await seedTenant(["purchasing"], "VN", "VND");
    const expenses = await seedTenant(["expenses", "people"], "DE", "EUR");
    const buyer = await member(purchases, ["purchasing.read", "expenses.read"]);
    const filer = await member(purchases, ["purchasing.read", "purchasing.write"]);
    const claimant = await member(expenses, [
      "expenses.read",
      "expenses.claims.submit",
      "purchasing.read",
    ]);
    const owner = await member(expenses, ["expenses.read", "expenses.claims.review"], "OWNER");
    const alternateWorkspace = await prisma.workspace.create({
      data: {
        tenantId: purchases.tenantId,
        legalEntityId: purchases.legalEntityId,
        name: "Second workspace",
        onboardingStatus: "DONE",
      },
    });
    await prisma.workspaceMembership.create({
      data: { workspaceId: alternateWorkspace.id, userId: buyer["x-user-id"], role: "MEMBER" },
    });
    const mainBill = await prisma.vendorBill.create({
      data: {
        tenantId: purchases.tenantId,
        workspaceId: purchases.workspaceId,
        billNumber: "SYN-809",
        supplierPartyId: "synthetic-export-supplier",
        sourceFilename: "supplier-original.pdf",
        currency: "VND",
        status: "APPROVED",
        amountScale: 0,
        subtotalCents: 1800,
        taxCents: 0,
        totalCents: 1800,
        dueCents: 1800,
        paidCents: 0,
        dueDate: createdAt,
        createdAt,
      },
    });
    const nextBill = await prisma.vendorBill.create({
      data: {
        tenantId: purchases.tenantId,
        workspaceId: purchases.workspaceId,
        billNumber: "SYN-810",
        currency: "VND",
        status: "APPROVED",
        subtotalCents: 350,
        taxCents: 0,
        totalCents: 350,
        dueCents: 350,
        paidCents: 0,
        createdAt: new Date("2026-03-19T14:00:00.000Z"),
      },
    });
    const restrictedBill = await prisma.vendorBill.create({
      data: {
        tenantId: purchases.tenantId,
        workspaceId: alternateWorkspace.id,
        billNumber: "SYN-RESTRICTED",
        currency: "VND",
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
        dueCents: 0,
        paidCents: 0,
        createdAt,
      },
    });
    const personalReceipt = await receipt(expenses, claimant["x-user-id"], "Personal train");
    const teamReceipt = await receipt(expenses, null, "Team exception");
    const expense = await prisma.expense.create({
      data: {
        tenantId: expenses.workspaceId,
        merchantName: "Workspace stationery",
        currency: "eur",
        status: "APPROVED",
        expenseDate: createdAt,
        totalAmountCents: 900,
        createdAt,
      },
    });
    const claimId = randomUUID();
    const originalClaim = await prisma.extKv.create({
      data: {
        tenantId: expenses.tenantId,
        moduleId: "expenses.claims",
        scope: `workspace:${expenses.workspaceId}:records`,
        key: claimId,
        createdAt,
        value: {
          id: claimId,
          claimantUserId: claimant["x-user-id"],
          staffId: "synthetic-staff",
          employeeName: "Private synthetic name",
          status: "DRAFT",
          version: 1,
          draft: {
            merchant: "Linden Rail",
            expenseDate: "2026-03-20",
            currency: "EUR",
            amountCents: 3500,
            category: "travel",
            purpose: "Private purpose field",
            paidPersonally: true,
          },
          receipts: [],
          submissions: [],
          history: [],
          createdAt: createdAt.toISOString(),
          updatedAt: createdAt.toISOString(),
        },
      },
    });

    const list = async (headers: typeof buyer, query = {}) => {
      const response = await http.get("/finance-inbox").set(headers).query(query).expect(200);
      expect(response.headers["cache-control"]).toContain("no-store");
      return ListFinanceInboxOutputSchema.parse(response.body);
    };
    const bills = await list(buyer, { pageSize: 1 });
    expect(bills.items).toMatchObject([
      { id: mainBill.id, amountScale: 0, amountMinor: 1800, filingStatus: null },
    ]);
    expect((await list(filer, { q: "SYN-809" })).items).toMatchObject([
      { filingStatus: "NOT_EXPORTED" },
    ]);
    await prisma.extKv.create({
      data: {
        tenantId: purchases.tenantId,
        moduleId: "purchasing",
        scope: `workspace:${purchases.workspaceId}:bill-exports`,
        key: `archived-row:${mainBill.id}`,
        value: {
          batchId: "a".repeat(64),
          row: {
            rowId: "b".repeat(64),
            sourceDigest: "c".repeat(64),
            replacesRowId: null,
            replacesBatchId: null,
            billId: mainBill.id,
            supplierId: "synthetic-export-supplier",
            billNumber: "SYN-809",
            billDate: null,
            dueDate: "2026-03-20",
            currency: "VND",
            amountScale: 0,
            status: "APPROVED",
            originalName: "supplier-original.pdf",
            revision: mainBill.updatedAt.toISOString(),
            accounted: false,
            originalMinor: 1800,
            liabilityMinor: 1800,
            settledMinor: 0,
            dueMinor: 1800,
            liabilityChangeMinor: 1800,
          },
        },
      },
    });
    expect((await list(filer, { q: "SYN-809" })).items).toMatchObject([
      { filingStatus: "EXPORTED" },
    ]);
    expect((await list(buyer, { q: "SYN-809" })).items).toMatchObject([{ filingStatus: null }]);
    expect(bills.sources.EXPENSE).toBe("UNAVAILABLE");
    expect(bills.nextCursor).toBeTruthy();
    const cursor = { cursor: bills.nextCursor ?? "", pageSize: 1 };
    const next = await list(buyer, cursor);
    expect(next.items.map(({ id }) => id)).toEqual([nextBill.id]);
    expect(await list(buyer, cursor)).toEqual(next);
    await http
      .get("/finance-inbox")
      .set({ ...buyer, "x-workspace-id": alternateWorkspace.id })
      .query(cursor)
      .expect(400);
    const other = await list({ ...buyer, "x-workspace-id": alternateWorkspace.id });
    expect(other.items.map(({ id }) => id)).toEqual([restrictedBill.id]);
    await http
      .get(`/purchasing/vendor-bills/${mainBill.id}`)
      .set({ ...buyer, "x-workspace-id": alternateWorkspace.id })
      .expect(404);
    await http
      .get("/finance-inbox")
      .set({ ...buyer, "x-workspace-id": expenses.workspaceId })
      .expect(403);

    const mine = await list(claimant);
    expect(mine.sources.VENDOR_BILL).toBe("UNAVAILABLE");
    expect(mine.items.map(({ id }) => id)).toEqual(
      expect.arrayContaining([personalReceipt, claimId, expense.id])
    );
    expect(mine.items).toHaveLength(3);
    expect(mine.items.find(({ id }) => id === expense.id)).toMatchObject({
      currency: "EUR",
      nextAction: "RECORD_PAYMENT",
      paymentStatus: "OUTSTANDING",
    });
    expect(JSON.stringify(mine)).not.toContain("Private purpose");
    expect(JSON.stringify(mine)).not.toContain("Private synthetic name");
    expect((await list(claimant, { q: "Team exception" })).items).toEqual([]);

    const team = await list(owner);
    expect(team.items.map(({ id }) => id)).toEqual(
      expect.arrayContaining([teamReceipt, expense.id])
    );
    expect(team.items).toHaveLength(2);
    await prisma.tenantAppInstall.create({
      data: {
        tenantId: purchases.tenantId,
        appId: "expenses",
        enabled: true,
        installedVersion: "1.0.0",
      },
    });
    const combinedExpense = await prisma.expense.create({
      data: {
        tenantId: purchases.workspaceId,
        merchantName: "Synthetic workspace cost",
        currency: "VND",
        status: "SUBMITTED",
        expenseDate: createdAt,
        totalAmountCents: 500,
        createdAt,
      },
    });
    const combined = await list(buyer);
    expect(combined.sources).toMatchObject({ VENDOR_BILL: "AVAILABLE", EXPENSE: "AVAILABLE" });
    expect(combined.items.map(({ id }) => id)).toEqual(
      expect.arrayContaining([mainBill.id, combinedExpense.id])
    );
    await http.get(`/expense-claims/${claimId}`).set(owner).expect(404);
    await http.get(`/expense-receipts/${personalReceipt}`).set(owner).expect(404);

    const bookkeeper = await member(expenses, ["expenses.claims.bookkeeping"]);
    const reopenedId = randomUUID();
    await prisma.extKv.create({
      data: {
        tenantId: originalClaim.tenantId,
        moduleId: originalClaim.moduleId,
        scope: originalClaim.scope,
        key: reopenedId,
        createdAt,
        value: {
          ...JSON.parse(JSON.stringify(originalClaim.value)),
          id: reopenedId,
          version: 3,
          status: "RETURNED",
          index: { approved: true },
          history: [
            { action: "APPROVE", version: 2, at: createdAt.toISOString(), note: null },
            {
              action: "REOPEN",
              version: 3,
              at: createdAt.toISOString(),
              note: "Synthetic correction",
            },
          ],
        },
      },
    });
    expect((await list(bookkeeper, { source: "CLAIM" })).items).toEqual([]);

    await prisma.vendorBill.delete({ where: { id: mainBill.id } });
    await http.get("/finance-inbox").set(buyer).query(cursor).expect(400);
    expect((await list(buyer, { pageSize: 1, source: "VENDOR_BILL" })).items).toMatchObject([
      { id: nextBill.id },
    ]);
  });

  it.skipIf(!process.env.FINANCE_INBOX_TEST_SSO_PROXY_KEY)(
    "authenticates exact CLI lookups and respects the selected workspace",
    async () => {
      const http = request(api!);
      const receipts = await seedTenant(["expenses", "people"], "DE", "EUR");
      const buying = await seedTenant(["purchasing"], "CA", "CAD");
      const claimant = await member(receipts, ["expenses.read", "expenses.claims.submit"]);
      const buyer = await member(buying, ["purchasing.read"]);
      const environment = "test";
      const origin = "https://app.corely.one";
      const key = process.env.FINANCE_INBOX_TEST_SSO_PROXY_KEY!;
      const expiration = new Date(Date.now() + 600_000);
      const makeSession = async (userId: string) => {
        const handle = ssoSecret();
        const familyId = randomUUID();
        await prisma.ssoCentralSession.create({
          data: {
            id: familyId,
            environment,
            userId,
            handleHash: ssoHash(ssoSecret()),
            credentialHash: ssoHash("fixture-no-password-login"),
            createdAt: new Date(),
            expiresAt: expiration,
            idleExpiresAt: expiration,
          },
        });
        await prisma.ssoAppSession.create({
          data: {
            id: randomUUID(),
            familyId,
            environment,
            userId,
            appKey: "cli",
            handleHash: ssoHash(handle),
            expiresAt: expiration,
            idleExpiresAt: expiration,
          },
        });
        return {
          Authorization: `Bearer ${handle}`,
          "X-Corely-SSO-Origin": origin,
          "X-Corely-SSO-Proxy-Key": key,
        };
      };
      const receiptId = await receipt(receipts, claimant["x-user-id"], "Synthetic company travel");
      const hiddenId = await receipt(receipts, buyer["x-user-id"], "Invisible receipt");
      const cli = await makeSession(claimant["x-user-id"]);
      const scope = { "X-Tenant-Id": receipts.tenantId, "X-Workspace-Id": receipts.workspaceId };
      await http
        .get("/finance-inbox")
        .set("Authorization", cli.Authorization)
        .set(scope)
        .expect(401);
      await http.get("/finance-inbox").set(cli).expect(400);
      await http.post("/finance-inbox").set(cli).set(scope).expect(404);
      const response = await http
        .get("/finance-inbox")
        .query({ source: "RECEIPT_DRAFT", recordId: receiptId })
        .set(cli)
        .set(scope)
        .expect(200);
      expect(response.body.items).toEqual([
        expect.objectContaining({
          source: "RECEIPT_DRAFT",
          id: receiptId,
          revision: expect.any(String),
        }),
      ]);
      expect(response.body.nextCursor).toBeNull();
      expect(response.body.sources.VENDOR_BILL).toBe("UNAVAILABLE");
      const hidden = await http
        .get("/finance-inbox")
        .query({ source: "RECEIPT_DRAFT", recordId: hiddenId })
        .set(cli)
        .set(scope)
        .expect(200);
      expect(hidden.body.items).toEqual([]);
      await http
        .get("/finance-inbox")
        .query({ recordId: receiptId })
        .set(cli)
        .set(scope)
        .expect(400);
      await http
        .get("/finance-inbox")
        .set(cli)
        .set({
          "X-Tenant-Id": buying.tenantId,
          "X-Workspace-Id": buying.workspaceId,
        })
        .expect(403);
    }
  );
});

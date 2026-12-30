import { randomUUID } from "node:crypto";
import { FINANCE_ROUTED_EXPENSE_PREFIX } from "../../expenses/domain/finance-routed-expense";
import { ssoHash, ssoSecret } from "../../identity/infrastructure/security/sso-crypto";
import {
  ListFinanceInboxOutputSchema,
  ListFinanceRegisterOutputSchema,
  StaffProfileSchema,
  VendorBillExportBatchSchema,
} from "@corely/contracts";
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
      !(
        /^\/finance945_test(?:_\w+)?$/.test(url.pathname) ||
        (url.port === "6954" && url.pathname === "/corely")
      )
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
    label: string,
    money: { currency: string; amountScale?: number } = { currency: "EUR" }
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
          ...money,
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
    const mixedScale = await http.get("/finance-inbox/register").set(buyer).expect(200);
    expect(ListFinanceRegisterOutputSchema.parse(mixedScale.body).pageTotals).toEqual([
      { currency: "VND", scale: 2, amountMinor: "180350", outstandingMinor: "180350" },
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
    const claimantOnly = await http
      .get("/finance-inbox/register")
      .set(owner)
      .query({ source: "CLAIM", recordId: claimId })
      .expect(200);
    expect(ListFinanceRegisterOutputSchema.parse(claimantOnly.body).items).toEqual([]);
    const ownRegister = await http
      .get("/finance-inbox/register")
      .set(claimant)
      .query({ source: "CLAIM", recordId: claimId })
      .expect(200);
    expect(ListFinanceRegisterOutputSchema.parse(ownRegister.body).items).toMatchObject([
      { id: claimId, register: { description: "Private purpose field", paymentReference: null } },
    ]);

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
      const peer = await member(receipts, ["expenses.read", "expenses.claims.submit"]);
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
      const hiddenId = await receipt(receipts, peer["x-user-id"], "Private teammate receipt");
      const cli = await makeSession(claimant["x-user-id"]);
      const scope = { "X-Tenant-Id": receipts.tenantId, "X-Workspace-Id": receipts.workspaceId };
      await http
        .get("/finance-inbox")
        .set("Authorization", cli.Authorization)
        .set(scope)
        .expect(401);
      await http.get("/finance-inbox").set(cli).expect(400);
      await http.post("/finance-inbox").set(cli).set(scope).expect(404);
      await http
        .get("/finance-inbox/register")
        .set("Authorization", cli.Authorization)
        .set(scope)
        .expect(401);
      await http.get("/finance-inbox/register").set(cli).expect(400);
      await http.post("/finance-inbox/register").set(cli).set(scope).expect(404);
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
      for (const [recordId, visible] of [
        [receiptId, true],
        [hiddenId, false],
      ] as const) {
        const register = await http
          .get("/finance-inbox/register")
          .query({ source: "RECEIPT_DRAFT", recordId })
          .set(cli)
          .set(scope)
          .expect(200);
        expect(
          ListFinanceRegisterOutputSchema.parse(register.body).items.map(({ id }) => id)
        ).toEqual(visible ? [recordId] : []);
      }
      await http
        .get("/finance-inbox/register")
        .set(cli)
        .set({ "X-Tenant-Id": buying.tenantId, "X-Workspace-Id": buying.workspaceId })
        .expect(403);
      const approvedExpense = await prisma.expense.create({
        data: {
          tenantId: receipts.workspaceId,
          merchantName: "Approved synthetic expense",
          currency: "EUR",
          status: "APPROVED",
          expenseDate: createdAt,
          totalAmountCents: 3200,
          createdAt,
        },
      });
      const expenseResponse = await http
        .get("/finance-inbox")
        .query({ source: "EXPENSE", recordId: approvedExpense.id })
        .set(cli)
        .set(scope)
        .expect(200);
      expect(ListFinanceInboxOutputSchema.parse(expenseResponse.body).items).toMatchObject([
        { id: approvedExpense.id, outstandingMinor: 3200, paymentStatus: "OUTSTANDING" },
      ]);
      const routedExpense = await prisma.expense.create({
        data: {
          id: FINANCE_ROUTED_EXPENSE_PREFIX + randomUUID(),
          tenantId: receipts.workspaceId,
          merchantName: "Already paid synthetic expense",
          currency: "EUR",
          status: "APPROVED",
          expenseDate: createdAt,
          totalAmountCents: 3200,
          createdAt,
        },
      });
      const routedResponse = await http
        .get("/finance-inbox")
        .query({ source: "EXPENSE", recordId: routedExpense.id })
        .set(cli)
        .set(scope)
        .expect(200);
      expect(ListFinanceInboxOutputSchema.parse(routedResponse.body).items).toMatchObject([
        {
          id: routedExpense.id,
          outstandingMinor: null,
          paymentStatus: null,
          nextAction: "RECONCILE",
        },
      ]);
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
  it("reads historical bills by exact source, applies filters, and reuses the authorized export", async () => {
    const http = request(api!);
    const purchases = await seedTenant(["purchasing"], "VN", "VND");
    const expenses = await seedTenant(["expenses", "people"], "DE", "EUR");
    const purchaser = await member(purchases, ["purchasing.read", "purchasing.write"]);
    const reader = await member(purchases, ["purchasing.read"]);
    const claimant = await member(expenses, ["expenses.read", "expenses.claims.submit"]);
    const bookkeeper = await member(expenses, ["expenses.read", "expenses.claims.bookkeeping"]);
    const bill = (
      billNumber: string,
      value: number,
      currency: string,
      status: "PAID" | "PARTIALLY_PAID" | "VOID",
      date: string
    ) =>
      prisma.vendorBill.create({
        data: {
          tenantId: purchases.tenantId,
          workspaceId: purchases.workspaceId,
          billNumber,
          internalBillRef: "Reference " + billNumber,
          supplierPartyId: "synthetic-historical-supplier",
          sourceFilename: "inbound.pdf",
          currency,
          status,
          amountScale: currency === "VND" ? 0 : null,
          subtotalCents: value,
          totalCents: value,
          paidCents: status === "PAID" ? value : 200,
          dueCents: status === "PAID" ? -100 : value - 200,
          taxCents: 0,
          createdAt: new Date(date),
          billDate: new Date("2026-03-01T00:00:00Z"),
          dueDate: new Date("2026-04-04T00:00:00Z"),
        },
      });
    const paid = await bill("ARCHIVE-ONE", 90000, "VND", "PAID", "2026-03-08T05:30:00Z");
    const partial = await bill(
      "ARCHIVE-TWO",
      2179,
      "EUR",
      "PARTIALLY_PAID",
      "2026-03-20T14:00:00Z"
    );
    await prisma.billPayment.createMany({
      data: [
        {
          tenantId: purchases.tenantId,
          vendorBillId: paid.id,
          amountCents: 90000,
          currency: "VND",
          paymentDate: new Date("2026-04-01T00:00:00Z"),
          method: "CARD",
          reference: "Synthetic receipt 801",
        },
        {
          tenantId: purchases.tenantId,
          vendorBillId: paid.id,
          amountCents: 90000,
          currency: "VND",
          paymentDate: new Date("2026-04-02T00:00:00Z"),
          method: "CASH",
          reference: "Reversed private reference",
          reversedAt: new Date("2026-04-03T00:00:00Z"),
        },
      ],
    });
    const submitter = reader["x-user-id"];
    const reviewer = purchaser["x-user-id"];
    const submissionId = randomUUID();
    const review = {
      submissionId,
      policyId: "synthetic-policy",
      reviewerUserId: reviewer,
      billRevision: paid.updatedAt.toISOString(),
      at: createdAt.toISOString(),
    };
    await prisma.extKv.create({
      data: {
        tenantId: purchases.tenantId,
        moduleId: "purchasing",
        scope: `workspace:${purchases.workspaceId}`,
        key: `bill-review:${paid.id}`,
        value: {
          schedule: null,
          history: [
            { ...review, id: randomUUID(), userId: submitter, action: "SUBMIT" },
            { ...review, id: randomUUID(), userId: reviewer, action: "APPROVE" },
          ],
        },
      },
    });
    const expense = await prisma.expense.create({
      data: {
        tenantId: expenses.workspaceId,
        merchantName: "Native paid expense",
        currency: "EUR",
        status: "PAID",
        expenseDate: createdAt,
        totalAmountCents: 4200,
        createdAt,
      },
    });
    const receiptId = await receipt(expenses, claimant["x-user-id"], "Private railway receipt", {
      currency: "VND",
      amountScale: 0,
    });
    await http.get("/finance-inbox/register").expect(401);
    const list = async (headers: typeof reader, filters: Record<string, string | number> = {}) => {
      const response = await http
        .get("/finance-inbox/register")
        .set(headers)
        .query(filters)
        .expect(200);
      expect(response.headers["cache-control"]).toContain("no-store");
      return ListFinanceRegisterOutputSchema.parse(response.body);
    };
    const history = await list(purchaser, { q: "Reference archive" });
    expect(history.items.map(({ id }) => id)).toEqual([partial.id, paid.id]);
    expect(history.items[1]).toMatchObject({
      paymentStatus: "SETTLED",
      nextAction: null,
      register: {
        paymentMethod: "CARD",
        paymentReference: "Synthetic receipt 801",
        paymentDate: "2026-04-01",
        hasPaymentHistory: true,
        assignedReviewer: reviewer,
        submittedBy: submitter,
        outstandingMinor: 0,
      },
    });
    expect(history.pageTotals).toEqual([
      { currency: "EUR", amountMinor: "2179", outstandingMinor: "1979", scale: 2 },
      { currency: "VND", amountMinor: "90000", outstandingMinor: "0", scale: 0 },
    ]);
    expect((await list(reader, { source: "VENDOR_BILL", recordId: paid.id })).items).toMatchObject([
      {
        id: paid.id,
        filingStatus: null,
        outstandingMinor: 0,
        register: { paymentReference: null, outstandingMinor: 0 },
      },
    ]);
    expect(
      (await list(reader, { source: "VENDOR_BILL", recordId: `${paid.id}-other` })).items
    ).toEqual([]);
    expect(
      (
        await list(reader, {
          status: "OPEN",
          dateField: "DUE",
          fromDate: "2026-04-04",
          toDate: "2026-04-04",
        })
      ).items.map(({ id }) => id)
    ).toEqual([partial.id]);
    expect(
      (await list(reader, { status: "SETTLED", dateField: "DOCUMENT", fromDate: "2026-03-03" }))
        .items
    ).toEqual([]);
    const first = await list(reader, { order: "OLDEST", pageSize: 1 });
    expect(first.items.map(({ id }) => id)).toEqual([paid.id]);
    const cursor = first.nextCursor!;
    expect(
      (await list(reader, { order: "OLDEST", pageSize: 1, cursor })).items.map(({ id }) => id)
    ).toEqual([partial.id]);
    await http
      .get("/finance-inbox/register")
      .set(reader)
      .query({ order: "NEWEST", cursor })
      .expect(400);
    await http.get("/finance-inbox/register").set(reader).query({ recordId: paid.id }).expect(400);
    expect((await list(claimant, { status: "SETTLED" })).items.map(({ id }) => id)).toEqual([
      expense.id,
    ]);
    expect(
      (await list(claimant, { source: "RECEIPT_DRAFT", recordId: receiptId })).items
    ).toMatchObject([{ id: receiptId, currency: "VND", amountMinor: 7400, amountScale: 0 }]);
    const inboxReceipt = await http
      .get("/finance-inbox")
      .set(claimant)
      .query({ source: "RECEIPT_DRAFT", q: "Private railway receipt" })
      .expect(200);
    expect(ListFinanceInboxOutputSchema.parse(inboxReceipt.body).items).toMatchObject([
      { id: receiptId, currency: "VND", amountMinor: 7400, amountScale: 0 },
    ]);
    expect(
      (await list(bookkeeper, { source: "RECEIPT_DRAFT", recordId: receiptId })).items
    ).toEqual([]);
    expect((await list(bookkeeper, { source: "VENDOR_BILL", recordId: paid.id })).items).toEqual(
      []
    );

    const claimReviewer = await member(expenses, ["expenses.claims.review"]);
    const claimId = randomUUID();
    const facts = {
      merchant: "Synthetic restaurant",
      expenseDate: "2026-03-19",
      amountCents: 5000,
      currency: "EUR",
      category: "meals",
      purpose: "Published meal purpose",
      allocation: [],
      missingReceiptReason: null,
    };
    const original = {
      id: randomUUID(),
      name: "synthetic-meal.pdf",
      mediaType: "application/pdf",
      size: 150,
      sha256: "f".repeat(64),
      addedAt: createdAt.toISOString(),
    };
    const approvedClaim = {
      tenantId: expenses.tenantId,
      moduleId: "expenses.claims",
      scope: `workspace:${expenses.workspaceId}:records`,
      key: claimId,
      createdAt,
      value: {
        id: claimId,
        claimantUserId: claimant["x-user-id"],
        staffId: "synthetic-staff",
        employeeName: "Synthetic claimant",
        status: "APPROVED",
        version: 3,
        draft: { ...facts, purpose: "Unsubmitted private correction", paidPersonally: true },
        receipts: [original],
        submissions: [
          {
            number: 1,
            version: 2,
            submittedAt: createdAt.toISOString(),
            facts,
            allocationLabels: [],
            receipts: [original],
          },
        ],
        approval: { policyId: "synthetic-policy", reviewerUserId: claimReviewer["x-user-id"] },
        history: [
          {
            action: "APPROVE",
            version: 3,
            at: createdAt.toISOString(),
            note: null,
            actorName: "Synthetic previous reviewer",
          },
        ],
        reimbursements: [
          {
            id: randomUUID(),
            submissionNumber: 1,
            amountCents: 1200,
            currency: "EUR",
            paidOn: "2026-04-04",
            reference: "Synthetic reimbursement 101",
            note: null,
            recordedAt: createdAt.toISOString(),
            recordedByName: null,
            voided: null,
          },
        ],
        index: { approved: true, openExport: true },
        createdAt: createdAt.toISOString(),
        updatedAt: createdAt.toISOString(),
      },
    };
    await prisma.extKv.create({ data: approvedClaim });
    const claimQuery = { source: "CLAIM", recordId: claimId };
    expect((await list(claimReviewer, claimQuery)).items).toMatchObject([
      {
        id: claimId,
        paymentStatus: null,
        filingStatus: null,
        outstandingMinor: null,
        register: {
          description: "Published meal purpose",
          paymentReference: null,
          outstandingMinor: null,
          hasDocuments: true,
          hasPaymentHistory: false,
          assignedReviewer: "Synthetic previous reviewer",
        },
      },
    ]);
    expect((await list(bookkeeper, claimQuery)).items).toMatchObject([
      {
        id: claimId,
        paymentStatus: "PARTIAL",
        filingStatus: "NOT_EXPORTED",
        outstandingMinor: 3800,
        register: {
          description: "Published meal purpose",
          paymentReference: "Synthetic reimbursement 101",
          outstandingMinor: 3800,
          hasDocuments: true,
          hasPaymentHistory: true,
        },
      },
    ]);
    expect((await list(claimant, claimQuery)).items).toMatchObject([
      { id: claimId, outstandingMinor: 3800 },
    ]);
    const claimsExport = "/expense-claims/exports";
    await http
      .post(claimsExport)
      .set(claimReviewer)
      .set("X-Idempotency-Key", "claim-export")
      .expect(403);
    const claimBatch = await http
      .post(claimsExport)
      .set(bookkeeper)
      .set("X-Idempotency-Key", "claim-export")
      .expect(201);
    expect(claimBatch.body).toMatchObject({ claimCount: 1, lineCount: 2 });
    const csv = await http
      .get(claimsExport + "/" + claimBatch.body.id + "/csv")
      .set(bookkeeper)
      .expect(200);
    expect(csv.body.csv).toContain("Synthetic reimbursement 101");
    expect(csv.body.csv).not.toContain("Unsubmitted private correction");
    expect((await list(bookkeeper, claimQuery)).items).toMatchObject([
      { filingStatus: "EXPORTED" },
    ]);

    const pendingClaimId = randomUUID();
    const reviewerStaffId = randomUUID();
    await prisma.extKv.createMany({
      data: [
        {
          tenantId: expenses.tenantId,
          moduleId: "people",
          scope: `workspace:${expenses.workspaceId}:profiles`,
          key: reviewerStaffId,
          value: StaffProfileSchema.parse({
            id: reviewerStaffId,
            workspaceId: expenses.workspaceId,
            displayName: "Synthetic current reviewer",
            accountId: claimReviewer["x-user-id"],
            version: 1,
            archivedAt: null,
            createdAt: createdAt.toISOString(),
            updatedAt: createdAt.toISOString(),
          }),
        },
        {
          tenantId: approvedClaim.tenantId,
          moduleId: approvedClaim.moduleId,
          scope: approvedClaim.scope,
          key: pendingClaimId,
          value: {
            ...approvedClaim.value,
            id: pendingClaimId,
            status: "SUBMITTED",
            version: 2,
            history: [],
            reimbursements: [],
            index: {},
          },
        },
      ],
    });
    expect(
      (await list(claimant, { source: "CLAIM", recordId: pendingClaimId })).items
    ).toMatchObject([{ register: { assignedReviewer: "Synthetic current reviewer" } }]);

    const exportPath = "/purchasing/vendor-bill-exports";
    const selection = { billIds: [paid.id, partial.id] };
    await http
      .post(exportPath)
      .set(reader)
      .set("X-Idempotency-Key", "selected-owner")
      .send(selection)
      .expect(403);
    const prepare = () =>
      http
        .post(exportPath)
        .set(purchaser)
        .set("X-Idempotency-Key", "selected-owner")
        .send(selection)
        .expect(201);
    const batch = VendorBillExportBatchSchema.parse((await prepare()).body);
    expect(batch.rows.map(({ billId }) => billId).sort()).toEqual([paid.id, partial.id].sort());
    expect((await prepare()).body).toEqual(batch);
    const voided = await bill("VOID-HISTORY", 5000, "EUR", "VOID", "2026-03-20T14:00:00Z");
    expect(
      (await list(reader, { source: "VENDOR_BILL", recordId: voided.id })).items
    ).toMatchObject([
      { id: voided.id, outstandingMinor: null, register: { outstandingMinor: null } },
    ]);
  });
});

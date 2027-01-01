import { randomUUID } from "node:crypto";
import {
  FinanceRuleOwnerEventSchema,
  FinanceRuleOwnerEventType,
  FinanceStatementPreviewSchema,
  PaymentBatchDetailSchema,
  PaymentBatchPreviewSchema,
  RecordBillPaymentOutputSchema,
  VendorBillTopUpViewSchema,
  type FinanceStatementMapping,
} from "@corely/contracts";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const database = process.env.FINANCE_STATEMENT_TEST_DATABASE_URL;
const api = process.env.FINANCE_STATEMENT_TEST_API_URL;
const root = "/finance/statement-import";
const date = "2020-03-19";
vi.setConfig({ testTimeout: 120_000 });

const bank: FinanceStatementMapping = {
  delimiter: "COMMA",
  dateOrder: "ISO",
  decimalMark: ".",
  debitValue: "D",
  creditValue: "C",
  columns: {
    externalId: "ID",
    date: "Date",
    currency: "CCY",
    direction: "Dir",
    amount: "Amount",
    reference: "Ref",
  },
};
const supplier: FinanceStatementMapping = {
  delimiter: "TAB",
  dateOrder: "DAY_FIRST",
  decimalMark: ",",
  debitValue: "OUT",
  creditValue: "IN",
  columns: {
    externalId: "Entry",
    date: "Day",
    currency: "Currency",
    direction: "Direction",
    amount: "Value",
    reference: "Memo",
  },
};

describe.skipIf(!database || !api)("statement import on the packaged local API", () => {
  let prisma: PrismaService;
  beforeAll(async () => {
    const connection = new URL(database!);
    if (
      connection.hostname !== "127.0.0.1" ||
      !["/corely_952_test", "/corely_958_test"].includes(connection.pathname) ||
      !["http://127.0.0.1:3952", "http://127.0.0.1:3958"].includes(new URL(api!).origin)
    ) {
      throw new Error("Use only a disposable local Finance test stack");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(() => prisma?.$disconnect());

  it("records only confirmed bank or supplier evidence in the owning workspace and safely replays", async () => {
    const http = request(api!);
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: "Synthetic statement workspace", slug: randomUUID() },
    });
    const { id: legalEntityId } = await prisma.legalEntity.create({
      data: {
        tenantId,
        kind: "COMPANY",
        legalName: "Synthetic import",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    const workspace = async (name: string) =>
      (
        await prisma.workspace.create({
          data: { tenantId, legalEntityId, name, onboardingStatus: "DONE" },
        })
      ).id;
    const bankWorkspace = await workspace("Synthetic bank workspace");
    const supplierWorkspace = await workspace("Synthetic supplier workspace");
    await prisma.tenantAppInstall.createMany({
      data: ["purchasing", "expenses"].map((appId) => ({
        tenantId,
        appId,
        enabled: true,
        installedVersion: "1.0.0",
      })),
    });
    await prisma.tenantFeatureOverride.createMany({
      data: ["purchasing", "expenses"].map((appId) => ({
        tenantId,
        featureKey: `app.${appId}.enabled`,
        valueJson: "true",
      })),
    });
    async function member(workspaceIds: string[], role: "OWNER" | "MEMBER", grants: string[]) {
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
      await prisma.workspaceMembership.createMany({
        data: workspaceIds.map((workspaceId) => ({ workspaceId, userId, role })),
      });
      await prisma.rolePermissionGrant.createMany({
        data: grants.map((permissionKey) => ({
          tenantId,
          roleId,
          permissionKey,
          effect: "ALLOW",
        })),
      });
      return (workspaceId: string) => ({
        "x-tenant-id": tenantId,
        "x-workspace-id": workspaceId,
        "x-user-id": userId,
      });
    }
    const purchasing = ["purchasing.read", "purchasing.write"];
    const owner = await member([bankWorkspace, supplierWorkspace], "OWNER", purchasing);
    const finance = await member([bankWorkspace], "MEMBER", purchasing);
    const reader = await member([bankWorkspace], "MEMBER", ["purchasing.read"]);
    const expenseWriter = await member([bankWorkspace], "MEMBER", ["expenses.write"]);
    const bankHeaders = owner(bankWorkspace);
    const supplierHeaders = owner(supplierWorkspace);
    await http.get(`${root}/settings`).expect(401);
    await http
      .put(`${root}/settings`)
      .set(reader(bankWorkspace))
      .send({ bank, supplier })
      .expect(403);
    await http.put(`${root}/settings`).set(bankHeaders).send({ bank, supplier: null }).expect(200);
    await http
      .put(`${root}/settings`)
      .set(supplierHeaders)
      .send({ bank: null, supplier })
      .expect(200);
    const supplierParty = await prisma.party.create({
      data: {
        tenantId,
        kind: "ORGANIZATION",
        displayName: "Synthetic source",
        roles: { create: { tenantId, role: "SUPPLIER" } },
      },
    });
    const bill = (
      workspaceId: string,
      billNumber: string,
      status: "APPROVED" | "DRAFT" = "APPROVED"
    ) =>
      prisma.vendorBill.create({
        data: {
          tenantId,
          workspaceId,
          supplierPartyId: supplierParty.id,
          status,
          currency: "EUR",
          billNumber,
          subtotalCents: 5000,
          taxCents: 0,
          totalCents: 5000,
          dueCents: 5000,
          paidCents: 0,
          ...(status === "DRAFT"
            ? {
                billDate: new Date(date),
                dueDate: new Date(date),
                lines: {
                  create: {
                    description: "Synthetic supplier line",
                    quantity: 1,
                    unitCostCents: 5000,
                  },
                },
              }
            : {}),
        },
      });
    const a = await bill(bankWorkspace, "SYN-A");
    const b = await bill(bankWorkspace, "SYN-B");
    const sources = [a, b].map(({ id }) => ({ kind: "BILL", id }));
    const batchPreview = await http
      .post("/finance/payment-batches/preview")
      .set(bankHeaders)
      .send({ sources })
      .expect(201);
    const lines = PaymentBatchPreviewSchema.parse(batchPreview.body).lines;
    expect(lines.map(({ state }) => state)).toEqual(["READY", "READY"]);
    const batch = await http
      .post("/finance/payment-batches")
      .set(bankHeaders)
      .set("x-idempotency-key", randomUUID())
      .send({ lines: lines.map(({ source, revision }) => ({ source, revision })) })
      .expect(201);
    const batchId = PaymentBatchDetailSchema.parse(batch.body).manifest.id;
    const bankFile = {
      source: "BANK",
      batchId,
      fileName: "synthetic.csv",
      content: [
        "ID,Date,CCY,Dir,Amount,Ref",
        `bank-1,${date},EUR,D,-50.00,`,
        `bank-2,${date},USD,D,-50.00,SYN-A`,
        `bank-3,${date},ZZZ,D,-50.00,SYN-A`,
        "bank-4,2999-03-19,EUR,D,-50.00,SYN-A",
      ].join("\n"),
    };
    const preview = async (headers: Record<string, string>, file: object, status = 201) => {
      const response = await http.post(`${root}/preview`).set(headers).send(file);
      expect(response.status, JSON.stringify(response.body)).toBe(status);
      return response;
    };
    await preview(reader(bankWorkspace), bankFile, 403);
    await preview(supplierHeaders, bankFile, 403);
    await preview(expenseWriter(bankWorkspace), bankFile, 403);
    const expensePreview = await preview(expenseWriter(bankWorkspace), {
      ...bankFile,
      batchId: undefined,
    });
    expect(FinanceStatementPreviewSchema.parse(expensePreview.body).rows[0].status).toBe(
      "UNMATCHED"
    );
    const invalidHeader = await preview(
      bankHeaders,
      { ...bankFile, content: "Unexpected,Columns\n1,2" },
      400
    );
    expect(invalidHeader.body).toMatchObject({
      detail: "Check for missing mapped columns or repeated column names",
      data: { issue: "INVALID_HEADER" },
    });
    const mapped = FinanceStatementPreviewSchema.parse((await preview(bankHeaders, bankFile)).body);
    expect(mapped.rows.map(({ status }) => status)).toEqual([
      "AMBIGUOUS",
      "MISMATCH",
      "UNSUPPORTED_CURRENCY",
      "FUTURE_DATE",
    ]);
    expect(await prisma.billPayment.count({ where: { tenantId } })).toBe(0);
    const choice = mapped.rows[0].candidates.find(({ source }) => source.id === a.id)!;
    const confirmation = {
      ...bankFile,
      fileDigest: mapped.fileDigest,
      batchVersion: mapped.batchVersion,
      line: 2,
      candidate: { source: choice.source, revision: choice.revision },
      confirmed: true,
    };
    const confirm = (headers: Record<string, string>, body: object, status = 201) =>
      http.post(`${root}/confirm`).set(headers).send(body).expect(status);
    await confirm(bankHeaders, { ...confirmation, confirmed: false }, 400);
    await confirm(bankHeaders, { ...confirmation, line: 5 }, 400);
    const concurrent = await Promise.all([
      confirm(bankHeaders, confirmation),
      confirm(finance(bankWorkspace), confirmation),
    ]);
    expect(concurrent.map(({ body }) => body.outcome).sort()).toEqual(["RECORDED", "REPLAYED"]);
    expect((await confirm(bankHeaders, confirmation)).body).toEqual({ outcome: "REPLAYED" });
    expect(await prisma.billPayment.count({ where: { tenantId } })).toBe(1);
    expect((await prisma.vendorBill.findUniqueOrThrow({ where: { id: b.id } })).dueCents).toBe(
      5000
    );
    expect(
      FinanceStatementPreviewSchema.parse((await preview(bankHeaders, bankFile)).body).rows[0]
        .status
    ).toBe("RECORDED");
    await prisma.vendorBill.update({
      where: { id: b.id },
      data: { sourceFilename: "synthetic-pending-original.pdf" },
    });
    const heldFile = {
      ...bankFile,
      content: `ID,Date,CCY,Dir,Amount,Ref\nbank-held,${date},EUR,D,-50.00,SYN-B`,
    };
    const held = FinanceStatementPreviewSchema.parse((await preview(bankHeaders, heldFile)).body);
    expect(held.rows[0]).toMatchObject({
      status: "MISMATCH",
      candidates: [{ source: { id: b.id }, canRecord: false }],
    });
    const heldCandidate = held.rows[0].candidates[0];
    await confirm(
      bankHeaders,
      {
        ...heldFile,
        fileDigest: held.fileDigest,
        batchVersion: held.batchVersion,
        line: 2,
        candidate: { source: heldCandidate.source, revision: heldCandidate.revision },
        confirmed: true,
      },
      409
    );

    const topUp = await bill(supplierWorkspace, "SYN-CREDIT", "DRAFT");
    const topUpPath = "/purchasing/vendor-bills/" + topUp.id;
    await http
      .put(`/purchasing/vendor-bills/${topUp.id}/purpose`)
      .set(supplierHeaders)
      .send({
        purpose: "BALANCE_TOP_UP",
        sourceReference: "credit-order",
        supportingEvidence: "Synthetic existing top-up",
        expectedVersion: 0,
        commandId: randomUUID(),
      })
      .expect(200);
    await http
      .post(topUpPath + "/approve")
      .set(supplierHeaders)
      .expect(201);
    const topUpPayment = await http
      .post(topUpPath + "/payments")
      .set(supplierHeaders)
      .set("x-idempotency-key", randomUUID())
      .send({
        amountCents: 5000,
        currency: "EUR",
        paymentDate: date,
        method: "OTHER",
        reference: "SYN-TOP-UP-PAYMENT",
        confirmedExternally: true,
      })
      .expect(201);
    expect(RecordBillPaymentOutputSchema.parse(topUpPayment.body).vendorBill).toMatchObject({
      status: "PAID",
      totals: { dueCents: 0, paidCents: 5000 },
    });
    const paidWithoutCredit = await http
      .get(topUpPath + "/top-up")
      .set(supplierHeaders)
      .expect(200);
    expect(VendorBillTopUpViewSchema.parse(paidWithoutCredit.body)).toMatchObject({
      paidMinor: 5000,
      creditStatus: "UNRECORDED",
      matchingCreditMinor: 0,
    });
    const creditFile = {
      source: "SUPPLIER",
      billIds: [topUp.id],
      fileName: "supplier.tsv",
      content:
        "Entry\tDay\tCurrency\tDirection\tValue\tMemo\ncredit-1\t19/03/2020\tEUR\tIN\t+12,50\tcredit-order",
    };
    const result = FinanceStatementPreviewSchema.parse(
      (await preview(supplierHeaders, creditFile)).body
    );
    expect(result.rows[0].status).toBe("PARTIAL");
    const creditChoice = result.rows[0].candidates[0];
    const creditConfirmation = {
      ...creditFile,
      fileDigest: result.fileDigest,
      batchVersion: result.batchVersion,
      line: 2,
      candidate: { source: creditChoice.source, revision: creditChoice.revision },
      confirmed: true,
    };
    expect((await confirm(supplierHeaders, creditConfirmation)).body).toEqual({
      outcome: "RECORDED",
    });
    expect((await confirm(supplierHeaders, creditConfirmation)).body).toEqual({
      outcome: "REPLAYED",
    });
    const recorded = await http
      .get(`/purchasing/vendor-bills/${topUp.id}/top-up`)
      .set(supplierHeaders)
      .expect(200);
    const recordedTopUp = VendorBillTopUpViewSchema.parse(recorded.body);
    expect(recordedTopUp).toMatchObject({
      paidMinor: 5000,
      creditStatus: "PARTIAL",
      matchingCreditMinor: 1250,
    });
    expect(recordedTopUp.credits).toHaveLength(1);
    const ownerEvents = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: FinanceRuleOwnerEventType },
    });
    const creditEvents = ownerEvents
      .map((event) => FinanceRuleOwnerEventSchema.parse(JSON.parse(event.payloadJson)))
      .filter((event) => event.event === "CREDIT_RECORDED");
    expect(creditEvents).toEqual([
      expect.objectContaining({
        workspaceId: supplierWorkspace,
        source: { kind: "BILL", id: topUp.id },
        evidenceId: recordedTopUp.credits[0].id,
      }),
    ]);
    expect(await prisma.billPayment.count({ where: { tenantId } })).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { tenantId, action: "finance.statement-import.confirmed" },
      })
    ).toBe(2);
    await http
      .put(`${root}/settings`)
      .set(supplierHeaders)
      .send({ bank: null, supplier: null })
      .expect(200);
    await preview(supplierHeaders, creditFile, 403);
    await http.get(`/purchasing/vendor-bills/${topUp.id}/top-up`).set(supplierHeaders).expect(200);
  });
});

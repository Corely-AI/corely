import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  ExpenseReceiptDraftSchema,
  ListExpenseReceiptDraftsSchema,
} from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { isRestrictedDocumentId } from "@corely/domain";
import { AUDIT_PORT, type AuditPort } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { json } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { InvoicePdfStorage } from "../../../shared/infrastructure/invoice-pdf-storage.module";
import { HEADER_TENANT_ID, HEADER_WORKSPACE_ID } from "../../../shared/request-context";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import {
  TOKEN_SERVICE_TOKEN,
  type TokenServicePort,
} from "../../identity/application/ports/token-service.port";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { ExpenseReceiptEmailModule } from "../expense-receipt-email.module";

vi.setConfig({ hookTimeout: 240_000, testTimeout: 60_000 });

type Headers = Record<string, string>;

const pdf = Buffer.from("%PDF-1.7\nsynthetic receipt\n");
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("synthetic")]);
const file = (bytes: Buffer, overrides: object = {}) => ({
  fileName: "parking.pdf",
  contentType: "application/pdf",
  base64: bytes.toString("base64"),
  idempotencyKey: randomUUID(),
  ...overrides,
});

describe("Expense receipt upload (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let app: INestApplication;
  const storage = new FakeObjectStoragePort();
  let tenantId: string;
  let workspaceId: string;
  let foreign: { tenantId: string; workspaceId: string };
  let writer: { userId: string; headers: Headers };
  let colleague: { userId: string; headers: Headers };
  let reader: { userId: string; headers: Headers };

  async function organization(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: `${label}@example.test`, idempotencyKey: label }));
    const { workspace } = await module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: label, kind: "COMPANY" });
    return { tenantId: owner.tenantId, workspaceId: workspace.id };
  }

  async function member(permissions: string[]) {
    const email = `${randomUUID()}@example.invalid`;
    const user = await db.client.user.create({
      data: { email, name: "Synthetic user", status: "ACTIVE", passwordHash: "not-a-login" },
    });
    const role = await db.client.role.create({ data: { tenantId, name: randomUUID() } });
    await db.client.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await db.client.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    await db.client.rolePermissionGrant.createMany({
      data: permissions.map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW" as const,
      })),
    });
    const authorization = `Bearer ${module
      .get<TokenServicePort>(TOKEN_SERVICE_TOKEN, { strict: false })
      .generateAccessToken({ userId: user.id, email, tenantId, roleIds: [role.id] })}`;
    return { userId: user.id, headers: { authorization, [HEADER_WORKSPACE_ID]: workspaceId } };
  }

  const api = () => request(app.getHttpServer());
  const upload = (headers: Headers, body: object) =>
    api().post("/expense-receipts").set(headers).send(body);
  const inbox = async (headers: Headers) =>
    ListExpenseReceiptDraftsSchema.parse(
      (await api().get("/expense-receipts").set(headers).expect(200)).body
    ).items;
  const drafts = () =>
    db.client.extKv.count({ where: { tenantId, moduleId: "expenses.receipt-email" } });

  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [ExpenseReceiptEmailModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(storage)
      .overrideProvider(InvoicePdfStorage)
      .useValue(new InvoicePdfStorage(storage, undefined, false))
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    app.use(json({ limit: "10mb" }));
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();

    foreign = await organization("receipt-upload-foreign");
    ({ tenantId, workspaceId } = await organization("receipt-upload"));
    writer = await member(["expenses.read", "expenses.write"]);
    colleague = await member(["expenses.read", "expenses.write"]);
    reader = await member(["expenses.read"]);
  });

  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  it("stores a private original and a draft for the uploader without email forwarding", async () => {
    const settings = await api().get("/expense-receipts/settings").set(writer.headers).expect(200);
    expect(settings.body.enabled).toBe(false);

    const response = await upload(writer.headers, file(pdf)).expect(201);
    const draft = ExpenseReceiptDraftSchema.parse(response.body);
    expect(draft).toMatchObject({
      filename: "parking.pdf",
      claimantUserId: writer.userId,
      submittedExpenseId: null,
      merchant: null,
      amountCents: null,
    });
    expect(response.headers["cache-control"]).toBe("no-store");

    expect((await inbox(writer.headers)).map(({ id }) => id)).toEqual([draft.id]);
    expect(await inbox(colleague.headers)).toEqual([]);
    await api().get(`/expense-receipts/${draft.id}`).set(colleague.headers).expect(404);
    const original = await api()
      .get(`/expense-receipts/${draft.id}/original`)
      .set(writer.headers)
      .expect(200);
    expect(original.body.url).toContain(draft.id);

    const document = await db.client.document.findFirstOrThrow({
      where: { tenantId },
      include: { files: true },
    });
    expect(isRestrictedDocumentId(document.id)).toBe(true);
    expect(document.files).toMatchObject([
      { isPublic: false, contentType: "application/pdf", sizeBytes: pdf.length },
    ]);
    expect(storage.objects.get(document.files[0].objectKey)?.bytes.equals(pdf)).toBe(true);
    expect(
      await db.client.auditLog.findFirstOrThrow({
        where: { tenantId, action: "expense.receipt.uploaded", entityId: draft.id },
      })
    ).toMatchObject({ actorUserId: writer.userId, entity: "ExpenseReceipt" });
  });

  it("returns the same draft for a retry and keeps different files apart", async () => {
    const stored = storage.objects.size;
    const count = await drafts();
    const body = file(png, { fileName: "supplies.png", contentType: "image/png" });
    const [first, second] = await Promise.all([
      upload(writer.headers, body),
      upload(writer.headers, body),
    ]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body).toEqual(first.body);
    expect((await upload(writer.headers, body).expect(201)).body).toEqual(first.body);
    expect(storage.objects.size).toBe(stored + 1);
    expect(await drafts()).toBe(count + 1);

    // The same key with other contents, or from another member, is a separate receipt.
    const changed = await upload(writer.headers, {
      ...body,
      base64: Buffer.concat([png, Buffer.from("changed")]).toString("base64"),
    }).expect(201);
    const shared = await upload(colleague.headers, body).expect(201);
    expect(new Set([first.body.id, changed.body.id, shared.body.id]).size).toBe(3);
    expect(shared.body.claimantUserId).toBe(colleague.userId);
    expect(await drafts()).toBe(count + 3);
  });

  it("requires sign-in, expense write permission and workspace membership", async () => {
    const stored = storage.objects.size;
    const count = await drafts();
    const selectors = { [HEADER_TENANT_ID]: tenantId, [HEADER_WORKSPACE_ID]: workspaceId };

    await upload(selectors, file(pdf)).expect(401);
    await upload(reader.headers, file(pdf)).expect(403);
    await upload((await member([])).headers, file(pdf)).expect(403);
    await upload(
      { ...writer.headers, [HEADER_WORKSPACE_ID]: foreign.workspaceId },
      file(pdf)
    ).expect(403);

    expect(storage.objects.size).toBe(stored);
    expect(await drafts()).toBe(count);
  });

  it("rejects files that are empty, mistyped, unsupported or too large", async () => {
    const stored = storage.objects.size;
    const count = await drafts();
    const tooLarge = Buffer.concat([pdf, Buffer.alloc(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES)]);
    // One byte over the limit encodes to the same base64 length as a file at the limit.
    const oneByteOver = Buffer.concat([
      pdf,
      Buffer.alloc(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES + 1 - pdf.length),
    ]);

    for (const body of [
      file(pdf, { contentType: "image/png" }),
      file(png),
      file(Buffer.from("plain text"), { fileName: "notes.txt", contentType: "text/plain" }),
      file(pdf, { base64: "" }),
      file(pdf, { base64: "not base64!" }),
      file(tooLarge),
      file(oneByteOver),
      file(pdf, { idempotencyKey: "" }),
      // Keys also travel as an HTTP header, so they are limited to header-safe characters.
      file(pdf, { idempotencyKey: "h\u00f3a-\u0111\u01a1n-1" }),
      file(pdf, { idempotencyKey: "two words" }),
      file(pdf, { tenantId: foreign.tenantId }),
    ]) {
      await upload(writer.headers, body).expect(400);
    }

    expect(storage.objects.size).toBe(stored);
    expect(await drafts()).toBe(count);
  });

  it("accepts a file of exactly the size limit", async () => {
    const atLimit = Buffer.concat([
      pdf,
      Buffer.alloc(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES - pdf.length),
    ]);
    const response = await upload(writer.headers, file(atLimit, { fileName: "limit.pdf" }));
    expect(response.status).toBe(201);
    const stored = await db.client.file.findFirstOrThrow({
      where: { tenantId, objectKey: { contains: response.body.id } },
    });
    expect(stored.sizeBytes).toBe(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES);
  });

  it("keeps the original of a retry that succeeds while another attempt fails", async () => {
    const stored = storage.objects.size;
    const count = await drafts();
    const body = file(Buffer.concat([pdf, Buffer.from("overlapping retry")]), {
      fileName: "retry.pdf",
    });
    const failure = vi
      .spyOn(module.get<AuditPort>(AUDIT_PORT, { strict: false }), "log")
      .mockRejectedValueOnce(new Error("Synthetic audit failure"));
    let responses;
    try {
      responses = await Promise.all([upload(writer.headers, body), upload(writer.headers, body)]);
    } finally {
      failure.mockRestore();
    }
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 500]);
    const draft = responses.find(({ status }) => status === 201)?.body;

    // The failed attempt removed only its own copy. The recorded draft keeps its original.
    const original = await db.client.file.findFirstOrThrow({
      where: { tenantId, objectKey: { contains: draft.id } },
    });
    expect(storage.objects.has(original.objectKey)).toBe(true);
    expect(storage.objects.size).toBe(stored + 1);
    expect(await drafts()).toBe(count + 1);
    expect((await upload(writer.headers, body).expect(201)).body).toEqual(draft);
    expect(storage.objects.size).toBe(stored + 1);
  });

  it("removes the stored original when the draft cannot be recorded", async () => {
    const stored = storage.objects.size;
    const count = await drafts();
    const failure = vi
      .spyOn(module.get<AuditPort>(AUDIT_PORT, { strict: false }), "log")
      .mockRejectedValueOnce(new Error("Synthetic audit failure"));
    try {
      await upload(writer.headers, file(pdf)).expect(500);
    } finally {
      failure.mockRestore();
    }
    expect(storage.objects.size).toBe(stored);
    expect(await drafts()).toBe(count);
  });

  it("submits a private company-card receipt as a business expense once", async () => {
    const body = file(pdf, { fileName: "mobile-meal.pdf", companyCapture: true });
    const initial = ExpenseReceiptDraftSchema.parse(
      (await upload(writer.headers, body).expect(201)).body
    );
    expect(initial.companyReceipt).toEqual({ paymentMethod: null, businessPurpose: "" });
    expect((await upload(writer.headers, body).expect(201)).body.id).toBe(initial.id);
    const path = `/expense-receipts/${initial.id}`;
    const details = {
      merchant: "Synthetic meal",
      expenseDate: "2026-12-10",
      currency: "JPY",
      amountCents: 500,
      category: "MEALS_CLIENT_ENTERTAINMENT",
      submit: true,
    };
    const refused = await api().patch(path).set(writer.headers).send(details);
    expect(refused.status).toBe(400);
    await api()
      .patch(path)
      .set(writer.headers)
      .send({ ...details, companyReceipt: null })
      .expect(400);
    await api().patch(path).set(colleague.headers).send(details).expect(404);
    const confirmed = {
      ...details,
      companyReceipt: {
        paymentMethod: "COMPANY_CARD",
        businessPurpose: "Discuss synthetic service requirements",
        mealDetails: { participants: "Private attendee" },
      },
    };
    await api()
      .patch(path)
      .set(writer.headers)
      .send({
        ...confirmed,
        companyReceipt: {
          ...confirmed.companyReceipt,
          mealDetails: {
            ...confirmed.companyReceipt.mealDetails,
            customerPartyId: "private-customer",
          },
        },
      })
      .expect(400);
    const result = await api().patch(path).set(writer.headers).send(confirmed).expect(200);
    expect(result.body.submittedExpenseId).toBe(initial.id);
    expect(result.body.companyReceipt.mealDetails).toEqual({ participants: "Private attendee" });
    expect((await api().patch(path).set(writer.headers).send(confirmed).expect(200)).body).toEqual(
      result.body
    );
    expect(
      (await inbox(writer.headers)).find(({ id }) => id === initial.id)?.companyReceipt
    ).toBeUndefined();
    await api().get(path).set(colleague.headers).expect(404);
    const expense = await db.client.expense.findUniqueOrThrow({ where: { id: initial.id } });
    expect(expense).toMatchObject({
      tenantId: workspaceId,
      totalAmountCents: 500,
      currency: "JPY",
      status: "SUBMITTED",
      deductiblePercent: null,
    });
    expect(
      await db.client.extKv.count({
        where: { tenantId, moduleId: "expenses.claims", scope: `workspace:${workspaceId}:records` },
      })
    ).toBe(0);
  });

  it("accepts a CLI session only through the trusted ingress and its own workspaces", async () => {
    const token = "R".repeat(43);
    const cli = {
      Authorization: `Bearer ${token}`,
      [HEADER_TENANT_ID]: tenantId,
      [HEADER_WORKSPACE_ID]: workspaceId,
    };
    const authenticate = vi
      .spyOn(module.get(SsoSessionService), "authenticateCli")
      .mockResolvedValue(writer.userId);
    const origin = vi.spyOn(module.get(SsoHttpSecurity), "origin");
    try {
      // Without the trusted ingress, the CLI token is never resolved.
      const direct = await upload(cli, file(pdf));
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();

      origin.mockReturnValue("https://app.example.test");
      const created = await upload(cli, file(pdf, { fileName: "cli.pdf" })).expect(201);
      expect(created.body).toMatchObject({ filename: "cli.pdf", claimantUserId: writer.userId });
      expect(authenticate).toHaveBeenCalledWith(token);
      expect(origin).toHaveBeenCalledWith(expect.anything(), true);
      expect((await inbox(cli)).map(({ id }) => id)).toContain(created.body.id);

      await upload(
        {
          ...cli,
          [HEADER_TENANT_ID]: foreign.tenantId,
          [HEADER_WORKSPACE_ID]: foreign.workspaceId,
        },
        file(pdf)
      ).expect(403);
      await upload({ ...cli, [HEADER_WORKSPACE_ID]: "" }, file(pdf)).expect(400);

      // Only upload and list accept a CLI session. Every other receipt route rejects it,
      // even through the trusted ingress, without resolving the CLI token.
      authenticate.mockClear();
      const id = created.body.id;
      for (const [method, path] of [
        ["get", "/expense-receipts/settings"],
        ["patch", "/expense-receipts/settings"],
        ["post", "/expense-receipts/settings/personal-address"],
        ["get", `/expense-receipts/${id}`],
        ["get", `/expense-receipts/${id}/original`],
        ["patch", `/expense-receipts/${id}`],
        ["post", `/expense-receipts/${id}/assignment`],
      ] as const) {
        await api()[method](path).set(cli).send({}).expect(401);
      }
      expect(authenticate).not.toHaveBeenCalled();
      await api().get(`/expense-receipts/${id}`).set(writer.headers).expect(200);

      authenticate.mockResolvedValue(reader.userId);
      await upload(cli, file(pdf)).expect(403);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
});

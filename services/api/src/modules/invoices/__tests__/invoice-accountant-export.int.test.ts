import type { INestApplication } from "@nestjs/common";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InvoiceAccountantManifestSchema } from "@corely/contracts";
import { createApiTestApp, createTestDb, type PostgresTestDb } from "@corely/testkit";
import { InvoicePdfStorage } from "../../../shared/infrastructure/invoice-pdf-storage.module";
import { invoicePdfObjectKey } from "../../../shared/infrastructure/invoice-pdf-object-key";
import { GenerateInvoicePdfWorker } from "../../background/runtime/modules/invoices/workers/generate-invoice-pdf.worker";
import { PlaywrightInvoicePdfRendererAdapter } from "../../background/runtime/modules/invoices/pdf/playwright-invoice-pdf-renderer.adapter";
import { JwtTokenService } from "../../identity/infrastructure/security/jwt.token-service";
import { EnableAppUseCase } from "../../platform/application/use-cases/enable-app.usecase";
import type { TestHarnessService } from "../../test-harness/test-harness.service";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("accountant export HTTP with PostgreSQL", () => {
  let app: INestApplication;
  let db: PostgresTestDb;

  beforeAll(async () => {
    db = await createTestDb();
    app = await createApiTestApp(db);
  });

  afterAll(async () => {
    await app?.close();
    await db?.down();
  });

  it("publishes one render atomically and exports its exact PDF only to the owning workspace", async () => {
    const harness = app.get<TestHarnessService>("TEST_HARNESS_SERVICE");
    const enableApp = app.get(EnableAppUseCase);
    const tokenService = new JwtTokenService();
    const seedOwner = async (name: string) => {
      const owner = await harness.seedTestData({
        email: `invoice-export-${name}@example.test`,
        password: "FixturePassword123!",
        tenantName: `Invoice export ${name}`,
      });
      await db.client.tenantFeatureOverride.createMany({
        data: ["app.invoices.enabled", "app.parties.enabled"].map((featureKey) => ({
          tenantId: owner.tenantId,
          featureKey,
          valueJson: "true",
          updatedBy: owner.userId,
        })),
        skipDuplicates: true,
      });
      await enableApp.execute({
        tenantId: owner.tenantId,
        appId: "invoices",
        actorUserId: owner.userId,
      });
      return {
        workspaceId: owner.workspaceId,
        headers: {
          "x-workspace-id": owner.workspaceId,
          authorization: `Bearer ${tokenService.generateAccessToken({
            userId: owner.userId,
            tenantId: owner.tenantId,
            email: owner.email,
            roleIds: [],
          })}`,
        },
      };
    };
    const owner = await seedOwner("owner");
    const outsider = await seedOwner("outsider");
    const invoice = await db.client.invoice.create({
      data: {
        id: "invoice-export-fixture",
        tenantId: owner.workspaceId,
        customerPartyId: "synthetic-customer",
        currency: "EUR",
        status: "ISSUED",
        number: "INV-EXPORT-101",
        issuedAt: new Date("2026-11-09T09:00:00Z"),
        billToName: "Synthetic recipient",
        billToCountry: "DE",
        issuerSnapshot: { name: "Synthetic issuer", address: { country: "DE" } },
        lines: {
          create: { id: "line-1", description: "Consultation", qty: 1, unitPriceCents: 10000 },
        },
        taxSnapshot: {
          subtotalAmountCents: 10000,
          taxTotalAmountCents: 1900,
          totalAmountCents: 11900,
          roundingMode: "PER_LINE",
          lines: [
            {
              lineId: "line-1",
              kind: "STANDARD",
              rateBps: 1900,
              netAmountCents: 10000,
              taxAmountCents: 1900,
              grossAmountCents: 11900,
            },
          ],
          totalsByKind: {
            STANDARD: { netAmountCents: 10000, taxAmountCents: 1900, grossAmountCents: 11900 },
          },
          flags: { needsReverseChargeNote: false, isSmallBusinessNoVatCharged: false },
        },
      },
    });
    const path = `/invoices/${invoice.id}/accountant-export`;
    const http = request(app.getHttpServer());
    await http.get(path).set(owner.headers).expect(409);

    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Synthetic invoice INV-EXPORT-101");
    const original = Buffer.from(await pdf.save());
    const legacyKey = `tenant/${owner.workspaceId}/invoices/${invoice.id}/invoice.pdf`;
    const sha256 = createHash("sha256").update(original).digest("hex");
    const objectKey = invoicePdfObjectKey({
      objectKey: legacyKey,
      invoiceId: invoice.id,
      issuance: { number: invoice.number!, issuedAt: invoice.issuedAt! },
      sha256,
    });
    const objects = new Map<string, Buffer>();
    const storage = app
      .get(InvoicePdfStorage)
      .forFile({ storageProvider: "gcs", bucket: "fixture" });
    vi.spyOn(storage, "putObject").mockImplementation(async ({ objectKey: key, bytes }) => {
      objects.set(key, bytes);
      return { sizeBytes: bytes.length };
    });
    const download = vi
      .spyOn(storage, "getObject")
      .mockImplementation(async ({ objectKey: key, maxBytes }) => {
        expect(key).toBe(objectKey);
        expect(maxBytes).toBe(original.length);
        return objects.get(key)!;
      });
    const document = await db.client.document.create({
      data: {
        tenantId: owner.workspaceId,
        type: "INVOICE_PDF",
        status: "PENDING",
        files: {
          create: {
            tenantId: owner.workspaceId,
            kind: "GENERATED",
            storageProvider: "gcs",
            bucket: "fixture",
            objectKey: legacyKey,
            contentType: "application/pdf",
          },
        },
        links: {
          create: { tenantId: owner.workspaceId, entityType: "INVOICE", entityId: invoice.id },
        },
      },
      include: { files: true },
    });

    const anotherPdf = await PDFDocument.create();
    anotherPdf.addPage().drawText("Slower rendering of the same invoice");
    const slowBytes = Buffer.from(await anotherPdf.save());
    const slowRender = Promise.withResolvers<Buffer>();
    const renderStarted = Promise.withResolvers<void>();
    vi.spyOn(app.get(PlaywrightInvoicePdfRendererAdapter), "renderInvoiceToPdf")
      .mockImplementationOnce(() => {
        renderStarted.resolve();
        return slowRender.promise;
      })
      .mockResolvedValueOnce(original);
    const worker = app.get(GenerateInvoicePdfWorker);
    const event = {
      tenantId: owner.workspaceId,
      invoiceId: invoice.id,
      documentId: document.id,
      fileId: document.files[0].id,
    };
    const first = expect(worker.handle(event)).rejects.toThrow(
      "The invoice PDF render was superseded before publication"
    );
    await renderStarted.promise;
    await worker.handle(event);
    slowRender.resolve(slowBytes);
    await first;
    await worker.handle(event);
    expect(objects.size).toBe(2);
    expect(await db.client.file.findUnique({ where: { id: event.fileId } })).toMatchObject({
      objectKey,
      sha256,
      sizeBytes: original.length,
    });

    await http.get(path).expect(401);
    await http.get(path).set(outsider.headers).expect(404);
    await http.get(`${path}?format=xml`).set(owner.headers).expect(400);
    expect(download).not.toHaveBeenCalled();

    const result = await http
      .get(path)
      .set(owner.headers)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (bytes: Buffer) => chunks.push(bytes));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      })
      .expect("Content-Type", "application/zip")
      .expect("Cache-Control", "private, no-store")
      .expect("Content-Disposition", 'attachment; filename="invoice-INV-EXPORT-101-accountant.zip"')
      .expect(200);
    const entries = unzipSync(result.body as Buffer);
    const manifest = InvoiceAccountantManifestSchema.parse(
      JSON.parse(Buffer.from(entries["invoice-manifest.json"]).toString("utf8"))
    );
    expect(Buffer.from(entries["invoice.pdf"])).toEqual(original);
    expect(manifest.original).toMatchObject({ sha256, checksumOrigin: "VERIFIED_AT_RENDER" });
    expect(manifest.invoice.tax.totalAmountCents).toBe(11900);

    // A replacement object cannot masquerade as the file that was saved by the renderer.
    const modified = Buffer.from(original);
    modified[9] ^= 1;
    objects.set(objectKey, modified);
    await http.get(path).set(owner.headers).expect(409);
    expect(await db.client.document.count({ where: { tenantId: owner.workspaceId } })).toBe(1);

    // A competing failure supersedes this generation without leaving a ready PDF.
    const pending = await db.client.document.update({
      where: { id: document.id },
      data: { status: "PENDING" },
    });
    const renderer = vi.mocked(app.get(PlaywrightInvoicePdfRendererAdapter).renderInvoiceToPdf);
    renderer.mockImplementationOnce(async () => {
      await db.client.document.update({
        where: { id: document.id },
        data: {
          status: "FAILED",
          errorMessage: "Competing attempt failed",
          updatedAt: new Date(pending.updatedAt.getTime() + 1),
        },
      });
      return original;
    });
    await expect(worker.handle(event)).rejects.toThrow(
      "The invoice PDF render was superseded before publication"
    );
    expect(await db.client.document.findUnique({ where: { id: document.id } })).toMatchObject({
      status: "FAILED",
      errorMessage: "Competing attempt failed",
    });
    renderer.mockResolvedValueOnce(original);
    await worker.handle(event);
    expect(await db.client.document.findUnique({ where: { id: document.id } })).toMatchObject({
      status: "READY",
    });

    // Begin a new generation, then change the issuance represented by its render.
    await db.client.document.update({
      where: { id: document.id },
      data: { status: "PENDING" },
    });
    const staleRender = Promise.withResolvers<Buffer>();
    const staleStarted = Promise.withResolvers<void>();
    vi.mocked(
      app.get(PlaywrightInvoicePdfRendererAdapter).renderInvoiceToPdf
    ).mockImplementationOnce(() => {
      staleStarted.resolve();
      return staleRender.promise;
    });
    const stalePublication = expect(worker.handle(event)).rejects.toThrow(
      "The issued invoice changed during PDF generation"
    );
    await staleStarted.promise;
    await db.client.invoice.update({
      where: { id: invoice.id },
      data: { number: "INV-EXPORT-102" },
    });
    staleRender.resolve(slowBytes);
    await stalePublication;
    expect(await db.client.file.findUnique({ where: { id: event.fileId } })).toMatchObject({
      objectKey,
      sha256,
    });
    expect(await db.client.document.findUnique({ where: { id: event.documentId } })).toMatchObject({
      status: "FAILED",
    });
  });
});

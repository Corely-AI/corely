import type { INestApplication } from "@nestjs/common";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InvoiceAccountantManifestSchema } from "@corely/contracts";
import { createApiTestApp, createTestDb, type PostgresTestDb } from "@corely/testkit";
import { InvoicePdfStorage } from "../../../shared/infrastructure/invoice-pdf-storage.module";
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

  it("returns the exact stored PDF ZIP to its workspace and rejects other workspaces and formats", async () => {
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
    const objectKey = "accountant-export-fixture.pdf";
    const sha256 = createHash("sha256").update(original).digest("hex");
    let storedObject = original;
    const storage = app
      .get(InvoicePdfStorage)
      .forFile({ storageProvider: "gcs", bucket: "fixture" });
    const download = vi
      .spyOn(storage, "getObject")
      .mockImplementation(async ({ objectKey: key }) => {
        expect(key).toBe(objectKey);
        return storedObject;
      });
    await db.client.document.create({
      data: {
        tenantId: owner.workspaceId,
        type: "INVOICE_PDF",
        status: "READY",
        files: {
          create: {
            tenantId: owner.workspaceId,
            kind: "GENERATED",
            storageProvider: "gcs",
            bucket: "fixture",
            objectKey,
            contentType: "application/pdf",
            sizeBytes: original.length,
            sha256,
          },
        },
        links: {
          create: { tenantId: owner.workspaceId, entityType: "INVOICE", entityId: invoice.id },
        },
      },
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
    storedObject = Buffer.from(original);
    storedObject[9] ^= 1;
    await http.get(path).set(owner.headers).expect(409);
    expect(await db.client.document.count({ where: { tenantId: owner.workspaceId } })).toBe(1);
  });
});

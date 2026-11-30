import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { ObjectReadLimitError } from "@corely/kernel";
import { invoicePdfObjectKey } from "@/shared/infrastructure/invoice-pdf-object-key";
import { DocumentAggregate } from "../../domain/document.aggregate";
import { InMemoryDocumentRepo } from "../../testkit/fakes/in-memory-document-repo";
import { InMemoryFileRepo } from "../../testkit/fakes/in-memory-file-repo";
import { FakeObjectStoragePort } from "../../testkit/fakes/fake-object-storage";
import { ReadStoredInvoicePdfUseCase } from "./read-stored-invoice-pdf.usecase";

const issuedAt = new Date("2026-11-09T08:59:00Z");
const issuance = { number: "INV-2026-101", issuedAt };
const legacyKey = "tenant/workspace/invoices/invoice/invoice.pdf";

async function setup() {
  const document = await PDFDocument.create();
  document.addPage().drawText("Synthetic invoice");
  const bytes = Buffer.from(await document.save());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const storage = new FakeObjectStoragePort();
  const getObject = vi.spyOn(storage, "getObject").mockResolvedValue(bytes);
  const documents = new InMemoryDocumentRepo();
  const files = new InMemoryFileRepo();
  const pdf = DocumentAggregate.create({
    id: "document",
    tenantId: "workspace",
    type: "INVOICE_PDF",
    status: "READY",
    createdAt: new Date("2026-11-09T09:00:00Z"),
    file: {
      id: "file",
      kind: "GENERATED",
      storageProvider: "gcs",
      bucket: storage.bucket(),
      objectKey: invoicePdfObjectKey({
        objectKey: legacyKey,
        invoiceId: "invoice",
        issuance,
        sha256,
      }),
      contentType: "application/pdf",
      sizeBytes: bytes.length,
      sha256,
      createdAt: new Date("2026-11-09T09:00:00Z"),
    },
  });
  await documents.create(pdf);
  documents.registerLink("workspace", "INVOICE", "invoice", "document");
  const file = pdf.files[0];
  await files.create(file);
  return {
    getObject,
    pdf,
    file,
    bytes,
    read: new ReadStoredInvoicePdfUseCase(documents, files, () => storage),
  };
}

describe("stored invoice PDF", () => {
  it("returns only the exact saved PDF bytes and authorized ownership metadata", async () => {
    const { read, bytes, file, getObject } = await setup();
    await expect(read.execute("other-workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_PENDING",
    });
    expect(getObject).not.toHaveBeenCalled();
    await expect(read.execute("workspace", "invoice", issuance)).resolves.toEqual({
      bytes,
      fileId: "file",
      documentId: "document",
      sha256: file.sha256,
      checksumOrigin: "VERIFIED_AT_RENDER",
    });
    expect(getObject).toHaveBeenCalledWith({
      tenantId: "workspace",
      objectKey: file.objectKey,
      maxBytes: bytes.length,
    });
  });

  it("blocks failed and pre-issuance PDFs even if an object exists", async () => {
    const { read, getObject, pdf } = await setup();
    await expect(
      read.execute("workspace", "invoice", { ...issuance, issuedAt: new Date("2026-11-10") })
    ).rejects.toMatchObject({ code: "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE" });
    pdf.markFailed("Private storage error", new Date());
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE",
    });
    expect(getObject).not.toHaveBeenCalled();
  });

  it("captures an intact legacy original without overwriting it or claiming renderer verification", async () => {
    const { read, getObject, file, bytes, pdf } = await setup();
    file.objectKey = legacyKey;
    file.sha256 = null;
    pdf.updatedAt = new Date("2026-11-01");
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE",
    });
    expect(getObject).not.toHaveBeenCalled();
    pdf.updatedAt = new Date("2026-11-10");
    await expect(read.execute("workspace", "invoice", issuance)).resolves.toMatchObject({
      bytes,
      checksumOrigin: "CAPTURED_AT_EXPORT",
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(file.sha256).toBeNull();
    const invalid = Buffer.from("%PDF-1.7\nInvalid legacy contents\n%%EOF");
    file.sizeBytes = invalid.length;
    getObject.mockResolvedValue(invalid);
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_MISMATCH",
    });
  });

  it("rejects bytes changed in storage without emitting an archive", async () => {
    const { read, bytes, getObject } = await setup();
    const changed = Buffer.from(bytes);
    changed[9] ^= 1;
    getObject.mockResolvedValue(changed);
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_MISMATCH",
    });
  });

  it("distinguishes a larger replacement object from a storage failure", async () => {
    const { read, getObject } = await setup();
    getObject.mockRejectedValueOnce(new ObjectReadLimitError());
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_MISMATCH",
    });
    getObject.mockRejectedValueOnce(new Error("Storage is unavailable"));
    await expect(read.execute("workspace", "invoice", issuance)).rejects.toMatchObject({
      code: "EXTERNAL_SERVICE_ERROR",
    });
  });

  it("requires the versioned PDF to match issuance independently of the document timestamp", async () => {
    const { read, pdf, getObject } = await setup();
    pdf.updatedAt = new Date("2026-11-01");
    await expect(read.execute("workspace", "invoice", issuance)).resolves.toMatchObject({
      checksumOrigin: "VERIFIED_AT_RENDER",
    });
    pdf.updatedAt = new Date("2026-11-30");
    getObject.mockClear();
    await expect(
      read.execute("workspace", "invoice", { ...issuance, number: "different" })
    ).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_PDF_UNAVAILABLE",
    });
    expect(getObject).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import type { InvoicePdfModelPort } from "../application/ports/invoice-pdf-model.port";
import { GenerateInvoicePdfWorker } from "./generate-invoice-pdf.worker";

const target = {
  tenantId: "workspace",
  invoiceId: "invoice",
  documentId: "document",
  fileId: "file",
};
const issuedAt = new Date("2026-11-09T09:00:00Z");
const model = {
  invoiceNumber: "INV-101",
  billToName: "Synthetic recipient",
  issueDate: "2026-11-09",
  currency: "EUR",
  items: [],
  totals: { subtotal: "100", total: "100" },
};

function workerFor(modelPort: InvoicePdfModelPort) {
  const publish = vi.fn().mockResolvedValue(true);
  const fail = vi.fn().mockResolvedValue(undefined);
  const render = vi.fn().mockResolvedValue(Buffer.from("%PDF-1.7"));
  const worker = new GenerateInvoicePdfWorker(
    {
      findById: vi.fn().mockResolvedValue({
        id: target.documentId,
        type: "INVOICE_PDF",
        status: "PENDING",
        updatedAt: issuedAt,
      }),
    },
    {
      findById: vi.fn().mockResolvedValue({
        documentId: target.documentId,
        tenantId: target.tenantId,
        kind: "GENERATED",
        objectKey: "tenant/workspace/invoices/invoice/invoice.pdf",
      }),
    },
    { forFile: vi.fn().mockReturnValue({ putObject: vi.fn().mockResolvedValue(undefined) }) },
    modelPort,
    { renderInvoiceToPdf: render },
    { publish, fail }
  );
  return { worker, publish, fail, render };
}

describe("invoice PDF issuance provenance", () => {
  it("rejects a draft model before rendering even if the invoice is now issued", async () => {
    const { worker, render, publish, fail } = workerFor({
      getInvoicePdfModel: vi.fn().mockResolvedValue(model),
      matchesIssuance: vi.fn().mockResolvedValue(true),
    });

    await expect(worker.handle(target)).rejects.toThrow("An issued invoice is required");
    expect(render).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(
      { ...target, documentUpdatedAt: issuedAt },
      "An issued invoice is required for PDF generation"
    );
  });

  it("keeps an issued render from becoming ready if its issuance changes before publication", async () => {
    const matchesIssuance = vi.fn().mockResolvedValue(false);
    const { worker, render, publish } = workerFor({
      getInvoicePdfModel: vi.fn().mockResolvedValue({
        ...model,
        issuedSource: { workspaceId: target.tenantId, issuedAt },
      }),
      matchesIssuance,
    });

    await expect(worker.handle(target)).rejects.toThrow("The issued invoice changed");
    expect(render).toHaveBeenCalledTimes(1);
    expect(matchesIssuance).toHaveBeenCalledWith(target.tenantId, target.invoiceId, {
      number: model.invoiceNumber,
      issuedAt,
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("retries a render whose document generation was superseded", async () => {
    const { worker, publish, fail } = workerFor({
      getInvoicePdfModel: vi.fn().mockResolvedValue({
        ...model,
        issuedSource: { workspaceId: target.tenantId, issuedAt },
      }),
      matchesIssuance: vi.fn().mockResolvedValue(true),
    });
    publish.mockResolvedValueOnce(false);

    await expect(worker.handle(target)).rejects.toThrow(
      "The invoice PDF render was superseded before publication"
    );
    expect(fail).toHaveBeenCalledWith(
      { ...target, documentUpdatedAt: issuedAt },
      "The invoice PDF render was superseded before publication"
    );
  });
});

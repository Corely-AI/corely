import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceAccountantManifestSchema } from "@corely/contracts";
import { InvoiceAggregate } from "../../domain/invoice.aggregate";
import { FakeInvoiceRepository } from "../../testkit/fakes/fake-invoice-repo";
import { ExportInvoiceForAccountantUseCase } from "./export-invoice-for-accountant.usecase";

const issuedAt = new Date("2026-11-09T09:00:00Z");
const context = { tenantId: "tenant-a", workspaceId: "workspace-a" };

function invoiceFixture() {
  return new InvoiceAggregate({
    id: "invoice-1",
    tenantId: context.workspaceId,
    customerPartyId: "customer-1",
    billToName: "Synthetic recipient",
    billToCountry: "DE",
    issuerSnapshot: { name: "Synthetic issuer", address: { country: "DE" } },
    number: "INV-2026-101",
    status: "ISSUED",
    issuedAt,
    currency: "EUR",
    lineItems: [
      { id: "line-a", description: "Short consultation", qty: 0.5, unitPriceCents: 6 },
      { id: "line-b", description: "Short follow-up", qty: 0.5, unitPriceCents: 6 },
    ],
    payments: [],
    createdAt: issuedAt,
    updatedAt: issuedAt,
    taxSnapshot: {
      subtotalAmountCents: 6,
      taxTotalAmountCents: 2,
      totalAmountCents: 8,
      roundingMode: "PER_LINE",
      lines: ["line-a", "line-b"].map((lineId) => ({
        kind: "STANDARD",
        lineId,
        rateBps: 1900,
        netAmountCents: 3,
        taxAmountCents: 1,
        grossAmountCents: 4,
      })),
      totalsByKind: { STANDARD: { netAmountCents: 6, taxAmountCents: 2, grossAmountCents: 8 } },
      flags: { needsReverseChargeNote: false, isSmallBusinessNoVatCharged: false },
    },
  });
}

describe("accountant export", () => {
  let pdf: Buffer;
  let invoice: InvoiceAggregate;
  let exporter: ExportInvoiceForAccountantUseCase;
  const execute = vi.fn();

  beforeEach(async () => {
    const document = await PDFDocument.create();
    document.addPage().drawText("Invoice INV-2026-101 | Net 0.06 | VAT 0.02 | Total 0.08");
    pdf = Buffer.from(await document.save());
    const repository = new FakeInvoiceRepository();
    invoice = invoiceFixture();
    await repository.create(context.workspaceId, invoice);
    execute.mockReset().mockResolvedValue({
      bytes: pdf,
      documentId: "document-1",
      fileId: "file-1",
      sha256: createHash("sha256").update(pdf).digest("hex"),
      checksumOrigin: "VERIFIED_AT_RENDER",
    });
    exporter = new ExportInvoiceForAccountantUseCase(repository, { execute });
  });

  const readManifest = (bytes: Buffer) => {
    const parts = unzipSync(bytes);
    return InvoiceAccountantManifestSchema.parse(
      JSON.parse(Buffer.from(parts["invoice-manifest.json"]).toString("utf8"))
    );
  };

  it("copies exact PDF bytes and reconciles the manifest to the committed per-line tax", async () => {
    const archive = await exporter.execute("invoice-1", context);
    const parts = unzipSync(archive.bytes);
    const manifest = readManifest(archive.bytes);

    expect(execute).toHaveBeenCalledWith(context.workspaceId, "invoice-1", {
      number: "INV-2026-101",
      issuedAt,
    });
    expect(archive.filename).toBe("invoice-INV-2026-101-accountant.zip");
    expect(Object.keys(parts)).toEqual(["invoice.pdf", "invoice-manifest.json"]);
    expect(Buffer.from(parts["invoice.pdf"])).toEqual(pdf);
    expect(manifest.original.sha256).toBe(createHash("sha256").update(pdf).digest("hex"));
    expect(manifest.invoice.lines.map((line) => line.quantity)).toEqual([0.5, 0.5]);
    expect(manifest.invoice.tax).toMatchObject({
      subtotalAmountCents: 6,
      taxTotalAmountCents: 2,
      totalAmountCents: 8,
    });
    expect(await exporter.execute("invoice-1", context)).toEqual(archive);
  });

  it("keeps cancellations and correction links visible without modifying the PDF", async () => {
    const before = readManifest((await exporter.execute("invoice-1", context)).bytes);
    invoice.status = "CANCELED";
    invoice.sourceType = "invoice_correction";
    invoice.sourceId = "original-id";
    const after = readManifest((await exporter.execute("invoice-1", context)).bytes);
    expect(after.invoice).toMatchObject({ canceled: true, correctsInvoiceId: "original-id" });
    expect(after.original).toEqual(before.original);
    expect(after.sourceVersion).not.toBe(before.sourceVersion);
  });

  it("supports a committed small-business invoice exempt from VAT", async () => {
    const tax = invoice.taxSnapshot!;
    tax.flags.isSmallBusinessNoVatCharged = true;
    tax.lines = tax.lines.map((line) => ({
      ...line,
      kind: "EXEMPT",
      rateBps: 0,
      taxAmountCents: 0,
      grossAmountCents: line.netAmountCents,
    }));
    tax.taxTotalAmountCents = 0;
    tax.totalAmountCents = 6;
    tax.totalsByKind = { EXEMPT: { netAmountCents: 6, taxAmountCents: 0, grossAmountCents: 6 } };
    const manifest = readManifest((await exporter.execute("invoice-1", context)).bytes);
    expect(manifest.invoice.tax.taxTotalAmountCents).toBe(0);
    expect(manifest.invoice.tax.flags.isSmallBusinessNoVatCharged).toBe(true);
  });

  it.each([
    { name: "a legacy rounding difference", net: 2, vat: 0 },
    { name: "a larger committed difference", net: 50, vat: 10 },
  ])("surfaces $name in time billing without changing the issued amounts", async ({ net, vat }) => {
    invoice.sourceType = "time_billing";
    invoice.lineItems[0].unitPriceCents = 5;
    const tax = invoice.taxSnapshot!;
    Object.assign(tax.lines[0], {
      netAmountCents: net,
      taxAmountCents: vat,
      grossAmountCents: net + vat,
    });
    tax.subtotalAmountCents = net + 3;
    tax.taxTotalAmountCents = vat + 1;
    tax.totalAmountCents = net + vat + 4;
    tax.totalsByKind.STANDARD = {
      netAmountCents: tax.subtotalAmountCents,
      taxAmountCents: tax.taxTotalAmountCents,
      grossAmountCents: tax.totalAmountCents,
    };

    const manifest = readManifest((await exporter.execute("invoice-1", context)).bytes);
    expect(manifest.invoice.lines[0]).toMatchObject({
      id: "line-a",
      quantity: 0.5,
      unitPriceCents: 5,
      calculatedNetAmountCents: 3,
    });
    expect(manifest.invoice.lines[1]).not.toHaveProperty("calculatedNetAmountCents");
    expect(manifest.invoice.tax.lines[0].netAmountCents).toBe(net);
    expect(manifest.invoice.tax.totalAmountCents).toBe(net + vat + 4);
  });

  it("rejects internally balanced VAT that does not match the German issued rounding rule", async () => {
    const tax = invoice.taxSnapshot!;
    tax.lines[0].taxAmountCents = 2;
    tax.lines[0].grossAmountCents = 5;
    tax.taxTotalAmountCents = 3;
    tax.totalAmountCents = 9;
    tax.totalsByKind.STANDARD = { netAmountCents: 6, taxAmountCents: 3, grossAmountCents: 9 };
    await expect(exporter.execute("invoice-1", context)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_SOURCE_INVALID",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects invalid or unsupported sources before reading a PDF", async () => {
    await expect(
      exporter.execute("invoice-1", { ...context, workspaceId: "workspace-b" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    invoice.status = "DRAFT";
    await expect(exporter.execute("invoice-1", context)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_ISSUED_REQUIRED",
    });
    invoice.status = "ISSUED";
    invoice.billToCountry = "AT";
    await expect(exporter.execute("invoice-1", context)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_SCOPE_UNSUPPORTED",
    });
    invoice.billToCountry = "DE";
    invoice.taxSnapshot!.taxTotalAmountCents = 1;
    await expect(exporter.execute("invoice-1", context)).rejects.toMatchObject({
      code: "INVOICE_ACCOUNTANT_SOURCE_INVALID",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("bounds concurrent PDF buffering and releases an export slot after failure", async () => {
    const read = Promise.withResolvers<never>();
    execute.mockImplementation(() => read.promise);
    const busy = Array.from({ length: 4 }, () => exporter.execute("invoice-1", context));
    const settled = Promise.allSettled(busy);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(4));
    await expect(exporter.execute("invoice-1", context)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
    read.reject(new Error("Storage is unavailable"));
    await settled;
    execute.mockResolvedValue({
      bytes: pdf,
      documentId: "document-1",
      fileId: "file-1",
      sha256: createHash("sha256").update(pdf).digest("hex"),
      checksumOrigin: "VERIFIED_AT_RENDER",
    });
    await expect(exporter.execute("invoice-1", context)).resolves.toHaveProperty("bytes");
  });
});

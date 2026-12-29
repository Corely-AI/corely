import { Inject, Injectable } from "@nestjs/common";
import { StandardFonts, PDFDocument } from "pdf-lib";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../shared/inbound-email/receipt-attachment";
import { VENDOR_BILL_DOCUMENTS, type VendorBillDocumentsPort } from "../../documents/public";
import type {
  DriveOriginal,
  DriveSourceActor,
  DriveSourceReader,
} from "../../integrations/public/drive-filing-source";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";

const extensions: Readonly<Record<string, string>> = {
  pdf: "pdf",
  png: "png",
  jpg: "jpg",
  jpeg: "jpg",
  xml: "xml",
};

@Injectable()
export class VendorBillDriveSource implements DriveSourceReader {
  readonly kind = "vendor-bill";

  constructor(
    private readonly bills: PrismaVendorBillRepository,
    @Inject(VENDOR_BILL_DOCUMENTS) private readonly documents: VendorBillDocumentsPort
  ) {}

  async approved(scope: DriveSourceActor, id: string) {
    const bill = await this.bills.findById(scope.tenantId, id, scope.workspaceId);
    if (
      !bill ||
      bill.workspaceId !== scope.workspaceId ||
      !bill.approvedAt ||
      !["APPROVED", "POSTED", "PARTIALLY_PAID", "PAID"].includes(bill.status)
    ) {
      return null;
    }
    const files: DriveOriginal[] = [];
    if (bill.sourceFilename) {
      files.push({
        key: "original",
        kind: "original",
        extension: extensions[bill.sourceFilename.split(".").at(-1)?.toLowerCase() ?? ""] ?? "bin",
        read: () => this.documents.read({ ...scope, billId: id }, MAX_INBOUND_ATTACHMENT_BYTES),
      });
    }
    const date = bill.billDate ?? bill.approvedAt.toISOString().slice(0, 10);
    const reference = bill.internalBillRef ?? bill.id;
    const revision = stableDigest({
      approvedAt: bill.approvedAt,
      source: bill.sourceFilename,
      supplier: bill.supplierPartyId,
      reference,
      billNumber: bill.billNumber,
      billDate: date,
      dueDate: bill.dueDate,
      currency: bill.currency,
      amountScale: bill.amountScale,
      lines: bill.lineItems,
      total: bill.totals.totalCents,
    });
    files.push({
      key: "summary",
      kind: "bill-summary",
      extension: "pdf",
      read: async () => ({
        bytes: await summaryPdf(bill, date, revision),
        contentType: "application/pdf",
      }),
    });
    return { date, reference, revision, files };
  }
}

async function summaryPdf(bill: VendorBillAggregate, date: string, revision: string) {
  const document = await PDFDocument.create();
  document.setTitle("Vendor bill summary");
  if (bill.approvedAt) {
    document.setCreationDate(bill.approvedAt);
    document.setModificationDate(bill.approvedAt);
  }
  document.setSubject(`Saved revision ${revision}`);
  const page = document.addPage();
  const heading = await document.embedFont(StandardFonts.HelveticaBold);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const printable = new Set(font.getCharacterSet());
  const text = (value: string) =>
    Array.from(value, (character) =>
      printable.has(character.codePointAt(0) ?? 0) ? character : "?"
    ).join("");
  const total =
    bill.amountScale === 0
      ? String(bill.totals.totalCents)
      : (bill.totals.totalCents / 100).toFixed(2);
  page.drawText("Vendor bill summary", { x: 48, y: 785, size: 23, font: heading });
  const lines = [
    "Generated from the approved revision. The original is filed separately.",
    `Bill reference: ${bill.internalBillRef ?? bill.id}`,
    `Supplier invoice: ${bill.billNumber ?? "—"}`,
    `Bill date: ${date}`,
    `Due date: ${bill.dueDate ?? "—"}`,
    `Approved total: ${bill.currency ?? ""} ${total}`.trim(),
    `Saved revision: ${revision}`,
  ];
  lines.forEach((value, index) => {
    page.drawText(text(value).slice(0, 100), { x: 48, y: 740 - index * 23, size: 11, font });
  });
  return Buffer.from(await document.save());
}

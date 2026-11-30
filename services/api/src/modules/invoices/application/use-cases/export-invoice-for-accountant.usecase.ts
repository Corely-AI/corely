import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import {
  InvoiceAccountantManifestSchema,
  TaxBreakdownDtoSchema,
  invoiceAccountantExportFilename,
  invoiceLineNetCents,
  type InvoiceAccountantManifest,
} from "@corely/contracts";
import {
  NotFoundError,
  RateLimitError,
  ValidationError,
  type UseCaseContext,
} from "@corely/kernel";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import type { ReadStoredInvoicePdfUseCase } from "../../../documents/public";
import { RoundingPolicy } from "../../../tax/public";

export class ExportInvoiceForAccountantUseCase {
  private activeExports = 0;

  constructor(
    private readonly invoices: InvoiceRepoPort,
    private readonly pdf: Pick<ReadStoredInvoicePdfUseCase, "execute">
  ) {}

  async execute(invoiceId: string, context: UseCaseContext) {
    if (!context.tenantId || !context.workspaceId) {
      throw new ValidationError("Choose a workspace before exporting an invoice.");
    }
    const workspaceId = context.workspaceId;
    const invoice = await this.invoices.findById(workspaceId, invoiceId);
    if (!invoice) {
      throw new NotFoundError("Invoice not found.");
    }

    const sourceInvoice = this.buildSourceInvoice(invoice);
    // Each download buffers a PDF and its ZIP. Bound concurrent assembly per API instance.
    if (this.activeExports >= 4) {
      throw new RateLimitError("Invoice exports are busy. Try again shortly.");
    }
    this.activeExports += 1;
    try {
      return await this.buildArchive(workspaceId, sourceInvoice);
    } finally {
      this.activeExports -= 1;
    }
  }

  private async buildArchive(
    workspaceId: string,
    sourceInvoice: InvoiceAccountantManifest["invoice"]
  ) {
    const { bytes, ...file } = await this.pdf.execute(workspaceId, sourceInvoice.id, {
      number: sourceInvoice.number,
      issuedAt: new Date(sourceInvoice.issuedAt),
    });
    const original = { ...file, filename: "invoice.pdf" as const, sizeBytes: bytes.length };
    const sourceVersion = createHash("sha256")
      .update(JSON.stringify({ invoice: sourceInvoice, pdfSha256: original.sha256 }))
      .digest("hex");
    const manifest = InvoiceAccountantManifestSchema.safeParse({
      formatVersion: 1,
      purpose: "MANUAL_ACCOUNTANT_REVIEW",
      jurisdiction: "DE",
      sourceVersion,
      invoice: sourceInvoice,
      original,
    });
    if (!manifest.success) {
      throw new ValidationError(
        "The stored invoice is missing fields required by the accountant export.",
        undefined,
        "INVOICE_ACCOUNTANT_SOURCE_INVALID"
      );
    }
    const archive = zipSync(
      {
        [original.filename]: bytes,
        "invoice-manifest.json": Buffer.from(JSON.stringify(manifest.data, null, 2) + "\n"),
      },
      { level: 0, mtime: new Date(1980, 0, 1) }
    );
    return {
      bytes: Buffer.from(archive),
      filename: invoiceAccountantExportFilename(sourceInvoice.number),
    };
  }

  private buildSourceInvoice(invoice: InvoiceAggregate): InvoiceAccountantManifest["invoice"] {
    const { number, issuedAt } = invoice;
    if (invoice.status === "DRAFT" || !number || !issuedAt) {
      throw new ValidationError(
        "Issue the invoice before exporting it.",
        undefined,
        "INVOICE_ACCOUNTANT_ISSUED_REQUIRED"
      );
    }

    if (
      invoice.currency !== "EUR" ||
      invoice.issuerSnapshot?.address?.country?.trim().toUpperCase() !== "DE" ||
      invoice.billToCountry?.trim().toUpperCase() !== "DE"
    ) {
      throw new ValidationError(
        "Accountant export supports domestic German invoices in EUR with stored billing addresses.",
        undefined,
        "INVOICE_ACCOUNTANT_SCOPE_UNSUPPORTED"
      );
    }

    const tax = TaxBreakdownDtoSchema.safeParse(invoice.taxSnapshot);
    if (!tax.success || !this.reconciles(invoice, tax.data)) {
      throw new ValidationError(
        "The stored invoice lines and tax snapshot are missing, unsupported, or do not reconcile.",
        undefined,
        "INVOICE_ACCOUNTANT_SOURCE_INVALID"
      );
    }

    const committedNets = new Map(tax.data.lines.map((line) => [line.lineId, line.netAmountCents]));
    return {
      id: invoice.id,
      number,
      issuedAt: issuedAt.toISOString(),
      invoiceDate: invoice.invoiceDate,
      currency: "EUR",
      canceled: invoice.status === "CANCELED",
      correctsInvoiceId: invoice.sourceType === "invoice_correction" ? invoice.sourceId : null,
      lines: [...invoice.lineItems]
        .sort((a, b) => a.id.localeCompare(b.id, "en"))
        .map(({ id, description, qty, unitPriceCents }) => {
          const line = { id, description, quantity: qty, unitPriceCents };
          if (invoice.sourceType !== "time_billing") {
            return line;
          }
          const calculatedNetAmountCents = invoiceLineNetCents(
            qty,
            unitPriceCents,
            invoice.sourceType
          );
          return calculatedNetAmountCents !== committedNets.get(id)
            ? { ...line, calculatedNetAmountCents }
            : line;
        }),
      tax: {
        ...tax.data,
        lines: [...tax.data.lines].sort((a, b) =>
          (a.lineId ?? "").localeCompare(b.lineId ?? "", "en")
        ),
      },
    };
  }

  private reconciles(
    invoice: InvoiceAggregate,
    tax: InvoiceAccountantManifest["invoice"]["tax"]
  ): boolean {
    if (
      tax.roundingMode !== "PER_LINE" ||
      tax.flags.needsReverseChargeNote ||
      invoice.lineItems.length !== tax.lines.length
    ) {
      return false;
    }

    const lineTaxes = new Map(tax.lines.map((line) => [line.lineId, line]));
    const totals = { net: 0, tax: 0 };
    for (const invoiceLine of invoice.lineItems) {
      const line = lineTaxes.get(invoiceLine.id);
      if (
        !line ||
        !invoiceLine.description.trim() ||
        line.netAmountCents < 0 ||
        (invoice.sourceType !== "time_billing" &&
          line.netAmountCents !==
            invoiceLineNetCents(invoiceLine.qty, invoiceLine.unitPriceCents, invoice.sourceType)) ||
        line.taxAmountCents < 0 ||
        line.grossAmountCents !== line.netAmountCents + line.taxAmountCents
      ) {
        return false;
      }

      const supported = tax.flags.isSmallBusinessNoVatCharged
        ? line.kind === "EXEMPT" && line.rateBps === 0 && line.taxAmountCents === 0
        : line.kind === "STANDARD" &&
          line.rateBps === 1900 &&
          line.taxAmountCents ===
            RoundingPolicy.calculateTaxCents(line.netAmountCents, line.rateBps);
      if (!supported) {
        return false;
      }
      lineTaxes.delete(invoiceLine.id);
      totals.net += line.netAmountCents;
      totals.tax += line.taxAmountCents;
    }

    const kind = tax.flags.isSmallBusinessNoVatCharged ? "EXEMPT" : "STANDARD";
    const group = tax.totalsByKind[kind];
    return (
      Object.keys(tax.totalsByKind).length === 1 &&
      group?.netAmountCents === totals.net &&
      group.taxAmountCents === totals.tax &&
      group.grossAmountCents === totals.net + totals.tax &&
      lineTaxes.size === 0 &&
      Number.isSafeInteger(totals.net + totals.tax) &&
      totals.net === tax.subtotalAmountCents &&
      totals.tax === tax.taxTotalAmountCents &&
      totals.net + totals.tax === tax.totalAmountCents
    );
  }
}

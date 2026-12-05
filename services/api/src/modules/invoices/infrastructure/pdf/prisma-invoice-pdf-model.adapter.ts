import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { invoiceDocumentLineNetCents, moneyAmountFromStorage } from "@corely/contracts";
import { InvoicePdfModelPort } from "../../application/ports/invoice-pdf-model.port";
import { IssuerSnapshot, PaymentDetailsSnapshot } from "../../domain/invoice.types";
import type { Prisma } from "@prisma/client";

type InvoiceWithLines = Prisma.InvoiceGetPayload<{
  include: { lines: true; legalEntity: true };
}>;

type PaymentMethodWithBankAccount = Prisma.PaymentMethodGetPayload<{
  include: { bankAccount: true };
}>;

function resolveReferenceTemplate(template: string, invoiceNumber: string): string {
  const normalizedInvoiceNumber = invoiceNumber.trim() || "DRAFT";

  return template.replace(/{invoiceNumber}/g, (_match, offset: number) => {
    const prefix = template.slice(0, offset);
    const hasInvPrefixBeforePlaceholder = /INV-\s*$/i.test(prefix);

    if (hasInvPrefixBeforePlaceholder && /^INV-/i.test(normalizedInvoiceNumber)) {
      return normalizedInvoiceNumber.replace(/^INV-/i, "");
    }

    return normalizedInvoiceNumber;
  });
}

@Injectable()
export class PrismaInvoicePdfModelAdapter implements InvoicePdfModelPort {
  constructor(private readonly prisma: PrismaService) {}

  async getInvoicePdfModel(
    tenantId: string,
    invoiceId: string
  ): Promise<{
    invoiceNumber: string;
    billFromName?: string;
    billFromAddress?: string;
    billToName: string;
    billToAddress?: string;
    issueDate: string;
    serviceDate?: string;
    dueDate?: string;
    currency: string;
    items: Array<{ description: string; qty: string; unitPrice: string; lineTotal: string }>;
    totals: { subtotal: string; vatRate?: string; vatAmount?: string; total: string };
    notes?: string;
    issuerInfo?: {
      taxId?: string;
      vatId?: string;
      phone?: string;
      email?: string;
      website?: string;
    };
    paymentSnapshot?: {
      type?: string;
      bankName?: string;
      accountHolderName?: string;
      iban?: string;
      bic?: string;
      label?: string;
      instructions?: string;
      referenceText?: string;
      payUrl?: string;
    };
  } | null> {
    const workspace = await this.prisma.workspace.findFirst({
      where: {
        OR: [{ id: tenantId }, { tenantId }],
      },
      include: { legalEntity: true },
      orderBy: { createdAt: "asc" },
    });
    const workspaceId = workspace?.id ?? tenantId;
    const platformTenantId = workspace?.tenantId ?? tenantId;

    let invoice: InvoiceWithLines | null = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenantId: workspaceId },
      include: { lines: true, legalEntity: true },
    });

    // Backward compatibility for callers still passing platform tenant id instead of workspace id.
    if (!invoice && workspaceId !== tenantId) {
      invoice = await this.prisma.invoice.findFirst({
        where: { id: invoiceId, tenantId },
        include: { lines: true, legalEntity: true },
      });
    }

    if (!invoice) {
      return null;
    }

    if (!invoice.number) {
      return null;
    }

    const issuerSnapshot = ((invoice as any).issuerSnapshot as IssuerSnapshot | null) ?? undefined;
    let legalEntity = invoice.legalEntity;

    if (!legalEntity) {
      legalEntity = workspace?.legalEntity ?? null;
    }

    const buildAddress = (address?: {
      line1?: string | null;
      line2?: string | null;
      city?: string | null;
      postalCode?: string | null;
      countryCode?: string | null;
      country?: string | null;
    }) => {
      if (!address) {
        return undefined;
      }
      const cityLine = [address.postalCode, address.city].filter(Boolean).join(" ");
      const parts = [
        address.line1,
        address.line2,
        cityLine,
        address.country ?? address.countryCode,
      ];
      return parts.filter(Boolean).join(", ");
    };

    const billFromAddress =
      buildAddress(issuerSnapshot?.address as any) ||
      (legalEntity?.address ? buildAddress(legalEntity.address as any) : undefined);

    // Build bill-to address
    const addressParts: string[] = [];
    if (invoice.billToAddressLine1) {
      addressParts.push(invoice.billToAddressLine1);
    }
    if (invoice.billToAddressLine2) {
      addressParts.push(invoice.billToAddressLine2);
    }
    const billToCityLine = [invoice.billToPostalCode, invoice.billToCity].filter(Boolean).join(" ");
    if (billToCityLine) {
      addressParts.push(billToCityLine);
    }
    if (invoice.billToCountry) {
      addressParts.push(invoice.billToCountry);
    }
    const billToAddress = addressParts.length > 0 ? addressParts.join(", ") : undefined;

    const formatDate = (value: Date | null | undefined) => {
      if (!value) {
        return undefined;
      }
      const iso = value.toISOString().slice(0, 10);
      return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    };

    const issueDateValue = invoice.invoiceDate ?? invoice.issuedAt ?? new Date();
    const issueDate = formatDate(issueDateValue) ?? formatDate(new Date())!;
    const dueDate = formatDate(invoice.dueDate);
    const serviceDate = issueDate ? `${issueDate} - ${issueDate}` : undefined;

    const taxProfile = await this.prisma.taxProfile.findFirst({
      where: { tenantId: platformTenantId },
      orderBy: { effectiveFrom: "desc" },
    });

    let vatRateBps = 0;
    if (taxProfile?.vatEnabled && taxProfile.regime !== "SMALL_BUSINESS") {
      const rate = await this.prisma.taxRate.findFirst({
        where: {
          tenantId: platformTenantId,
          effectiveFrom: { lte: issueDateValue },
          taxCode: { kind: "STANDARD", isActive: true },
        },
        orderBy: { effectiveFrom: "desc" },
      });
      vatRateBps = rate?.rateBps ?? 0;
    }
    if (vatRateBps === 0 && legalEntity?.countryCode === "DE" && taxProfile?.vatEnabled !== false) {
      vatRateBps = 1900;
    }

    const invoiceLines = invoice.lines.map((line) => ({
      ...line,
      unitPriceCents: moneyAmountFromStorage(line.unitPriceMinor ?? line.unitPriceCents),
    }));

    // Calculate totals
    const subtotalCents = invoiceLines.reduce(
      (sum, line) => sum + invoiceDocumentLineNetCents(invoice, line),
      0
    );
    const vatCents = Math.round((subtotalCents * vatRateBps) / 10000);
    const totalCents = subtotalCents + vatCents;

    // Format currency helper
    const formatCurrency = (cents: number): string => {
      const isVnd = invoice.currency === "VND";
      const decimalPlaces = isVnd ? 0 : 2;
      const locale = isVnd ? "vi-VN" : legalEntity?.countryCode === "DE" ? "de-DE" : "en-US";
      const formatted = new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      }).format(cents / 10 ** decimalPlaces);
      return `${formatted} ${invoice.currency}`;
    };

    // Map line items
    const items = invoiceLines.map((line) => ({
      description: line.description,
      qty: String(line.draftQuantity ?? line.qty),
      unitPrice: formatCurrency(line.unitPriceCents),
      lineTotal: formatCurrency(invoiceDocumentLineNetCents(invoice, line)),
    }));

    const paymentDetailsSnapshot =
      ((invoice as any).paymentSnapshot as PaymentDetailsSnapshot | null) ??
      ((invoice as any).paymentDetails as PaymentDetailsSnapshot | null) ??
      undefined;
    let paymentSnapshot:
      | {
          type?: string;
          bankName?: string;
          accountHolderName?: string;
          iban?: string;
          bic?: string;
          label?: string;
          instructions?: string;
          referenceText?: string;
          payUrl?: string;
        }
      | undefined;

    if (paymentDetailsSnapshot) {
      const referenceTemplate = paymentDetailsSnapshot.referenceTemplate || "INV-{invoiceNumber}";
      const referenceText = resolveReferenceTemplate(referenceTemplate, invoice.number);

      paymentSnapshot = {
        ...paymentDetailsSnapshot,
        referenceText,
      };
    }

    if (!paymentSnapshot) {
      let paymentMethod: PaymentMethodWithBankAccount | null = null;

      if (invoice.paymentMethodId) {
        paymentMethod = await this.prisma.paymentMethod.findFirst({
          where: { id: invoice.paymentMethodId, isActive: true },
          include: { bankAccount: true },
        });
      }

      if (!paymentMethod) {
        const fallbackLegalEntityId = invoice.legalEntityId ?? workspace?.legalEntityId;
        if (fallbackLegalEntityId) {
          paymentMethod = await this.prisma.paymentMethod.findFirst({
            where: {
              tenantId: platformTenantId,
              legalEntityId: fallbackLegalEntityId,
              isActive: true,
            },
            include: { bankAccount: true },
            orderBy: [{ isDefaultForInvoicing: "desc" }, { updatedAt: "desc" }],
          });
        }
      }

      if (paymentMethod) {
        paymentSnapshot = this.toPaymentSnapshot(paymentMethod, invoice.number);
      }
    }

    return {
      invoiceNumber: invoice.number,
      billFromName: issuerSnapshot?.name ?? legalEntity?.legalName,
      billFromAddress,
      billToName: invoice.billToName || "Unknown",
      billToAddress,
      issueDate,
      serviceDate,
      dueDate,
      currency: invoice.currency,
      items,
      totals: {
        subtotal: formatCurrency(subtotalCents),
        vatRate: vatRateBps ? `${(vatRateBps / 100).toFixed(0)}%` : undefined,
        vatAmount: vatRateBps ? formatCurrency(vatCents) : undefined,
        total: formatCurrency(totalCents),
      },
      notes: invoice.notes || undefined,
      issuerInfo: {
        taxId: issuerSnapshot?.taxId ?? legalEntity?.taxId ?? undefined,
        vatId: issuerSnapshot?.vatId ?? legalEntity?.vatId ?? undefined,
        phone: issuerSnapshot?.contact?.phone ?? legalEntity?.phone ?? undefined,
        email: issuerSnapshot?.contact?.email ?? legalEntity?.email ?? undefined,
        website: issuerSnapshot?.contact?.website ?? legalEntity?.website ?? undefined,
      },
      paymentSnapshot,
    };
  }

  private toPaymentSnapshot(paymentMethod: PaymentMethodWithBankAccount, invoiceNumber: string) {
    const referenceTemplate = paymentMethod.referenceTemplate || "INV-{invoiceNumber}";
    const referenceText = resolveReferenceTemplate(referenceTemplate, invoiceNumber);
    const bankAccount = paymentMethod.bankAccount;

    return {
      type: paymentMethod.type,
      label: paymentMethod.label,
      instructions: paymentMethod.instructions ?? undefined,
      payUrl: paymentMethod.payUrl ?? undefined,
      referenceText,
      accountHolderName: bankAccount?.accountHolderName ?? undefined,
      iban: bankAccount?.iban ?? undefined,
      bic: bankAccount?.bic ?? undefined,
      bankName: bankAccount?.bankName ?? undefined,
    };
  }
}

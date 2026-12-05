import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import {
  invoiceDocumentAmountScale,
  invoiceDocumentLineNetCents,
  moneyAmountFromStorage,
} from "@corely/contracts";
import type { InvoicePdfIssuance } from "@/shared/infrastructure/invoice-pdf-object-key";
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

function readLockedTaxSnapshot(value: unknown):
  | {
      subtotalAmountCents: number;
      taxTotalAmountCents: number;
      totalAmountCents: number;
      vatRateBps?: number;
      hasVat: boolean;
    }
  | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const snapshot = value as Record<string, unknown>;
  const subtotalAmountCents = snapshot.subtotalAmountCents;
  const taxTotalAmountCents = snapshot.taxTotalAmountCents;
  const totalAmountCents = snapshot.totalAmountCents;

  if (
    typeof subtotalAmountCents !== "number" ||
    typeof taxTotalAmountCents !== "number" ||
    typeof totalAmountCents !== "number"
  ) {
    return undefined;
  }

  const lines = Array.isArray(snapshot.lines) ? snapshot.lines : [];
  const rates = new Set<number>();
  for (const line of lines) {
    const rate = (line as { rateBps?: unknown } | null)?.rateBps;
    if (typeof rate === "number" && Number.isInteger(rate) && rate >= 0) {
      rates.add(rate);
    }
  }

  return {
    subtotalAmountCents,
    taxTotalAmountCents,
    totalAmountCents,
    vatRateBps: rates.size === 1 ? rates.values().next().value : undefined,
    hasVat: taxTotalAmountCents > 0 || [...rates].some((rate) => rate > 0),
  };
}

@Injectable()
export class PrismaInvoicePdfModelAdapter implements InvoicePdfModelPort {
  constructor(private readonly prisma: PrismaService) {}

  async matchesIssuance(workspaceId: string, invoiceId: string, issuance: InvoicePdfIssuance) {
    return !!(await this.prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        tenantId: workspaceId,
        number: issuance.number,
        issuedAt: issuance.issuedAt,
        status: { not: "DRAFT" },
      },
      select: { id: true },
    }));
  }

  async getInvoicePdfModel(
    tenantId: string,
    invoiceId: string
  ): Promise<{
    invoiceNumber: string;
    issuedSource?: { workspaceId: string; issuedAt: Date };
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

    const issuerSnapshot = invoice.issuerSnapshot as IssuerSnapshot | null;
    const currentLegalEntity = invoice.legalEntity ?? workspace?.legalEntity;
    // A saved issuer describes the issued document, even when optional fields are absent.
    const legalEntity = issuerSnapshot ? null : currentLegalEntity;
    const issuerCountry = issuerSnapshot?.address?.country ?? currentLegalEntity?.countryCode;

    type Address = {
      line1?: string | null;
      line2?: string | null;
      city?: string | null;
      postalCode?: string | null;
      countryCode?: string | null;
      country?: string | null;
    };
    const buildAddress = (address?: Address | null) => {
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
      buildAddress(issuerSnapshot?.address ?? (legalEntity?.address as Address | undefined)) ||
      undefined;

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

    const formatDate = (value: Date) => {
      const iso = value.toISOString().slice(0, 10);
      return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    };

    const issueDateValue = invoice.invoiceDate ?? invoice.issuedAt ?? new Date();
    const issueDate = formatDate(issueDateValue);
    const dueDate = invoice.dueDate ? formatDate(invoice.dueDate) : undefined;
    const serviceStart = invoice.serviceDateStart && formatDate(invoice.serviceDateStart);
    const serviceEnd = invoice.serviceDateEnd && formatDate(invoice.serviceDateEnd);
    const serviceDate =
      serviceStart && serviceEnd
        ? serviceStart === serviceEnd
          ? serviceStart
          : `${serviceStart} - ${serviceEnd}`
        : undefined;

    const invoiceLines = invoice.lines.map((line) => ({
      ...line,
      unitPriceCents: moneyAmountFromStorage(line.unitPriceMinor ?? line.unitPriceCents),
    }));

    const lockedTaxSnapshot = readLockedTaxSnapshot(invoice.taxSnapshot);
    const subtotalCents =
      lockedTaxSnapshot?.subtotalAmountCents ??
      invoiceLines.reduce((sum, line) => sum + invoiceDocumentLineNetCents(invoice, line), 0);
    let vatCents = lockedTaxSnapshot?.taxTotalAmountCents ?? 0;
    let totalCents = lockedTaxSnapshot?.totalAmountCents ?? subtotalCents;
    let vatRateBps = lockedTaxSnapshot?.vatRateBps ?? 0;

    if (!lockedTaxSnapshot) {
      const taxProfile = await this.prisma.taxProfile.findFirst({
        where: { tenantId: platformTenantId },
        orderBy: { effectiveFrom: "desc" },
      });

      if (taxProfile?.vatEnabled && taxProfile.regime === "STANDARD_VAT") {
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
      const usesStandardVat =
        !taxProfile || (taxProfile.vatEnabled && taxProfile.regime === "STANDARD_VAT");
      if (vatRateBps === 0 && issuerCountry === "DE" && usesStandardVat) {
        vatRateBps = 1900;
      }

      vatCents = Math.round((subtotalCents * vatRateBps) / 10000);
      totalCents = subtotalCents + vatCents;
    }

    const decimalPlaces = invoiceDocumentAmountScale(invoice);
    const formatCurrency = (minor: number): string => {
      const isVnd = invoice.currency === "VND";
      const locale = isVnd ? "vi-VN" : issuerCountry === "DE" ? "de-DE" : "en-US";
      const formatted = new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      }).format(minor / 10 ** decimalPlaces);
      return `${formatted} ${invoice.currency}`;
    };

    // Map line items
    const items = invoiceLines.map((line) => ({
      description: line.description,
      qty: String(line.draftQuantity ?? line.qty),
      unitPrice: formatCurrency(line.unitPriceCents),
      lineTotal: formatCurrency(invoiceDocumentLineNetCents(invoice, line)),
    }));

    const paymentDetailsSnapshot = (invoice.paymentSnapshot ??
      invoice.paymentDetails) as PaymentDetailsSnapshot | null;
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
      ...(invoice.issuedAt && invoice.status !== "DRAFT"
        ? { issuedSource: { workspaceId: invoice.tenantId, issuedAt: invoice.issuedAt } }
        : {}),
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
        vatRate: vatRateBps ? `${vatRateBps / 100}%` : undefined,
        vatAmount:
          (lockedTaxSnapshot?.hasVat ?? vatRateBps > 0) ? formatCurrency(vatCents) : undefined,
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

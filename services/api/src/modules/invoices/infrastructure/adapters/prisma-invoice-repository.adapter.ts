import { Injectable } from "@nestjs/common";
import { moneyAmountFromStorage } from "@corely/contracts";
import { expandedMoneyColumns, getPrismaClient, PrismaService } from "@corely/data";
import { Prisma } from "@prisma/client";
import {
  InvoiceChangedError,
  InvoiceNumberConflictError,
} from "../../application/ports/invoice-repository.port";
import {
  InvoiceReminderCandidate,
  InvoiceRepoPort,
  ListInvoicesFilters,
  ListInvoicesResult,
} from "../../application/ports/invoice-repository.port";
import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import { mapPrismaInvoiceToAggregate } from "./prisma-invoice-aggregate.mapper";
import { invoiceListDeletionReasons } from "../../domain/invoice-list-visibility";
import type {
  InvoiceCreditAdjustment,
  InvoiceLine,
  InvoicePayment,
} from "../../domain/invoice.types";
import { ConflictError, type LocalDate, type TransactionContext } from "@corely/kernel";

const toPrismaDate = (localDate: LocalDate | null): Date | null =>
  localDate ? new Date(`${localDate}T00:00:00.000Z`) : null;

const toPrismaLine = ({ qty, unitPriceCents, ...line }: InvoiceLine, retainExpanded = false) => {
  const { legacy, expanded } = retainExpanded
    ? { legacy: 0, expanded: unitPriceCents }
    : expandedMoneyColumns(unitPriceCents);
  return {
    ...line,
    qty: Math.ceil(qty),
    vietnamVatClassificationId: line.vietnamVatClassificationId ?? null,
    // Legacy column name. Used for the exact quantity on drafts and issued invoices.
    draftQuantity: Number.isInteger(qty) ? null : qty,
    unitPriceCents: legacy,
    unitPriceMinor: expanded,
  };
};

const lineAmountKey = (description: string, quantity: number, amount: number) =>
  JSON.stringify([description, quantity, amount]);

function settlementAmount(amount: number) {
  const { legacy, expanded } = expandedMoneyColumns(amount);
  return { amountCents: legacy, amountMinor: expanded };
}

@Injectable()
export class PrismaInvoiceRepoAdapter implements InvoiceRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async save(
    workspaceId: string,
    invoice: InvoiceAggregate,
    options: { expectedRevision: number; tx?: TransactionContext }
  ): Promise<void> {
    if (workspaceId !== invoice.tenantId) {
      throw new Error("Workspace mismatch when saving invoice");
    }
    if (invoice.status === "PAID" && invoice.payments.length === 0) {
      throw new Error("Cannot persist PAID invoice without payment records");
    }

    const persist = async (client: Prisma.TransactionClient) => {
      const retained = new Map<string, number>();
      if (invoice.status === "DRAFT" && invoice.currency === "VND") {
        const existing = await client.invoiceLine.findMany({
          where: {
            invoiceId: invoice.id,
            invoice: { tenantId: workspaceId, currency: invoice.currency },
            unitPriceMinor: { not: null },
          },
          select: { description: true, qty: true, draftQuantity: true, unitPriceMinor: true },
        });
        for (const line of existing) {
          if (line.unitPriceMinor !== null) {
            const key = lineAmountKey(
              line.description,
              line.draftQuantity ?? line.qty,
              moneyAmountFromStorage(line.unitPriceMinor)
            );
            retained.set(key, (retained.get(key) ?? 0) + 1);
          }
        }
      }
      const result = await client.invoice.updateMany({
        where: { id: invoice.id, tenantId: workspaceId, revision: options.expectedRevision },
        data: { ...this.invoiceData(invoice), revision: { increment: 1 } },
      });
      if (result.count !== 1) {
        throw new InvoiceChangedError();
      }

      if (invoice.status === "DRAFT") {
        await client.invoiceLine.deleteMany({
          where: { invoiceId: invoice.id, id: { notIn: invoice.lineItems.map(({ id }) => id) } },
        });
        for (const draftLine of invoice.lineItems) {
          const key = lineAmountKey(draftLine.description, draftLine.qty, draftLine.unitPriceCents);
          const available = retained.get(key) ?? 0;
          const { id, ...line } = toPrismaLine(draftLine, available > 0);
          if (available > 0) {
            retained.set(key, available - 1);
          }
          await client.invoiceLine.upsert({
            where: { id, invoiceId: invoice.id },
            update: line,
            create: { id, invoiceId: invoice.id, ...line },
          });
        }
      }
      await this.syncPayments(client, invoice.id, invoice.payments);
      await this.appendCredits(client, workspaceId, invoice.id, invoice.credits);
    };

    try {
      if (options.tx) {
        await persist(getPrismaClient(this.prisma, options.tx));
      } else {
        await this.prisma.$transaction(persist);
      }
      invoice.revision = options.expectedRevision + 1;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = error.meta?.target;
        const driverError = error.meta?.driverAdapterError as
          | { cause?: { constraint?: { fields?: string[] } } }
          | undefined;
        const reportedFields = Array.isArray(target)
          ? target
          : driverError?.cause?.constraint?.fields;
        const fields = reportedFields?.map((field) => String(field).replace(/^"|"$/g, ""));
        if (
          target === "Invoice_tenantId_number_key" ||
          (fields?.includes("tenantId") && fields.includes("number"))
        ) {
          throw new InvoiceNumberConflictError("Invoice number is already in use.");
        }
        if (
          target === "InvoiceCreditAdjustment_workspaceId_reference_key" ||
          (fields?.includes("workspaceId") && fields.includes("reference"))
        ) {
          throw new ConflictError(
            "This credit reference has already been applied in this workspace."
          );
        }
        if (
          target === "Invoice_one_issued_correction_per_original" ||
          target === "Invoice_one_active_correction_per_original" ||
          (fields?.includes("tenantId") && fields.includes("sourceId"))
        ) {
          throw new ConflictError("A correction has already been issued for the original invoice.");
        }
      }
      throw error;
    }
  }

  async create(
    workspaceId: string,
    invoice: InvoiceAggregate,
    tx?: TransactionContext
  ): Promise<void> {
    if (workspaceId !== invoice.tenantId || invoice.status !== "DRAFT") {
      throw new Error("Only a draft belonging to the workspace can be created");
    }
    await getPrismaClient(this.prisma, tx).invoice.create({
      data: {
        ...this.invoiceData(invoice),
        id: invoice.id,
        tenantId: workspaceId,
        createdAt: invoice.createdAt,
        lines: { create: invoice.lineItems.map((line) => toPrismaLine(line)) },
      },
    });
  }

  private invoiceData(invoice: InvoiceAggregate) {
    // Snapshots originate from wire-safe DTOs and contain only JSON values.
    const snapshot = (value: unknown) =>
      value === null ? Prisma.DbNull : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
    return {
      customerPartyId: invoice.customerPartyId,
      number: invoice.number,
      status: invoice.status,
      currency: invoice.currency,
      notes: invoice.notes,
      terms: invoice.terms,
      invoiceDate: toPrismaDate(invoice.invoiceDate),
      serviceDateStart: toPrismaDate(invoice.servicePeriod?.startDate ?? null),
      serviceDateEnd: toPrismaDate(invoice.servicePeriod?.endDate ?? null),
      dueDate: toPrismaDate(invoice.dueDate),
      issuedAt: invoice.issuedAt,
      sentAt: invoice.sentAt,
      billToName: invoice.billToName,
      billToEmail: invoice.billToEmail,
      billToVatId: invoice.billToVatId,
      billToAddressLine1: invoice.billToAddressLine1,
      billToAddressLine2: invoice.billToAddressLine2,
      billToCity: invoice.billToCity,
      billToPostalCode: invoice.billToPostalCode,
      billToCountry: invoice.billToCountry,
      updatedAt: invoice.updatedAt,
      hiddenFromList: invoice.hiddenFromList,
      pdfStorageKey: invoice.pdfStorageKey,
      pdfGeneratedAt: invoice.pdfGeneratedAt,
      pdfSourceVersion: invoice.pdfSourceVersion,
      pdfStatus: invoice.pdfStatus,
      pdfFailureReason: invoice.pdfFailureReason,
      sourceType: invoice.sourceType,
      sourceId: invoice.sourceId,
      documentAmountScale: invoice.documentAmountScale,
      releasedRejectedCorrectionAt: invoice.releasedRejectedCorrectionAt,
      paymentDetails: snapshot(invoice.paymentDetails),
      taxSnapshot: snapshot(invoice.taxSnapshot),
      issuerSnapshot: snapshot(invoice.issuerSnapshot),
      paymentSnapshot: snapshot(invoice.paymentSnapshot),
      legalEntityId: invoice.legalEntityId,
      paymentMethodId: invoice.paymentMethodId,
    };
  }

  async findById(
    workspaceId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<InvoiceAggregate | null> {
    const data = await getPrismaClient(this.prisma, tx).invoice.findFirst({
      where: { id, tenantId: workspaceId },
      include: {
        lines: true,
        credits: { orderBy: { appliedAt: "asc" } },
        payments: {
          orderBy: { paidAt: "asc" },
        },
      },
    });
    return data ? mapPrismaInvoiceToAggregate(data) : null;
  }

  async findBySource(
    workspaceId: string,
    sourceType: string,
    sourceId: string
  ): Promise<InvoiceAggregate | null> {
    const data = await this.prisma.invoice.findFirst({
      where: {
        tenantId: workspaceId,
        sourceType,
        sourceId,
      },
      include: {
        lines: true,
        credits: { orderBy: { appliedAt: "asc" } },
        payments: {
          orderBy: { paidAt: "asc" },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return data ? mapPrismaInvoiceToAggregate(data) : null;
  }

  async list(
    workspaceId: string,
    filters: ListInvoicesFilters,
    pagination: { page?: number; pageSize: number; cursor?: string }
  ): Promise<ListInvoicesResult> {
    const { page = 1, pageSize, cursor } = pagination;
    const where: any = {
      tenantId: workspaceId,
      AND: [
        {
          OR: [
            { hiddenFromList: false },
            {
              hiddenFromList: null,
              OR: [
                { status: { not: "CANCELED" } },
                { notes: null },
                { notes: { notIn: invoiceListDeletionReasons } },
              ],
            },
          ],
        },
      ],
    };

    // Standard filters
    if (filters.status) {
      where.status = filters.status; // Legacy scalar status
    }
    // Handle status array if passed via standard list kit filters?
    // For now, if 'filters.structuredFilters' contains status, we could use it, but keeping legacy valid is priority.

    if (filters.customerPartyId) {
      where.customerPartyId = filters.customerPartyId;
    }

    if (filters.fromDate || filters.toDate) {
      where.createdAt = {}; // Note: Legacy used createdAt, ideally should be issuedAt? Keeping legacy behavior.
      if (filters.fromDate) {
        where.createdAt.gte = filters.fromDate;
      }
      if (filters.toDate) {
        where.createdAt.lte = filters.toDate;
      }
    }

    if (filters.dueFrom || filters.dueTo) {
      where.dueDate = {
        gte: filters.dueFrom ? (toPrismaDate(filters.dueFrom) ?? undefined) : undefined,
        lte: filters.dueTo ? (toPrismaDate(filters.dueTo) ?? undefined) : undefined,
      };
    }

    // New "q" search
    if (filters.q) {
      where.OR = [
        { number: { contains: filters.q, mode: "insensitive" } },
        { billToName: { contains: filters.q, mode: "insensitive" } },
      ];
    }

    // Sort
    let orderBy: any = { issuedAt: "desc" };
    if (filters.sort) {
      // Simple single sort support for now, e.g. "issuedAt:asc" or "totalCents:desc"
      const [field, dir] = filters.sort.split(":");
      const direction = dir === "asc" ? "asc" : "desc";

      const allowedSorts = ["issuedAt", "createdAt", "totalCents", "number", "status", "dueDate"];
      if (allowedSorts.includes(field)) {
        orderBy = { [field]: direction };
      }
    }

    // Structured filters (placeholder for robust implementation)
    if (filters.structuredFilters && Array.isArray(filters.structuredFilters)) {
      // Loop through and apply additional Prisma where clauses for known fields
      // e.g. [{ field: "status", value: ["DRAFT", "ISSUED"], operator: "in" }]
      for (const f of filters.structuredFilters) {
        if (f.field === "status" && f.operator === "in" && Array.isArray(f.value)) {
          where.status = { in: f.value };
        }
        if (f.field === "issueDate" && f.operator === "between" && Array.isArray(f.value)) {
          // Handle range
          where.issuedAt = { gte: new Date(f.value[0]), lte: new Date(f.value[1]) };
        }
      }
    }

    const [total, results] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        take: pageSize,
        skip: cursor ? 1 : (page - 1) * pageSize,
        ...(cursor ? { cursor: { id: cursor } } : {}),
        orderBy: filters.stableRecentOrder ? [{ createdAt: "desc" }, { id: "asc" }] : orderBy,
        include: {
          lines: true,
          credits: { orderBy: { appliedAt: "asc" } },
          payments: {
            orderBy: { paidAt: "asc" },
          },
        },
      }),
    ]);

    const items = results.map(mapPrismaInvoiceToAggregate);

    const nextCursor = items.length === pageSize ? items[items.length - 1].id : null;
    return { items, nextCursor, total };
  }

  async listReminderCandidates(
    workspaceId: string,
    sentBefore: Date
  ): Promise<InvoiceReminderCandidate[]> {
    const rows = await this.prisma.invoice.findMany({
      where: {
        tenantId: workspaceId,
        status: "SENT",
        sentAt: { lte: sentBefore },
      },
      select: {
        id: true,
        number: true,
        billToEmail: true,
        sentAt: true,
        status: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      number: row.number ?? null,
      billToEmail: row.billToEmail ?? null,
      sentAt: row.sentAt ?? null,
      status: row.status as any,
    }));
  }

  async isInvoiceNumberTaken(workspaceId: string, number: string): Promise<boolean> {
    const count = await this.prisma.invoice.count({ where: { tenantId: workspaceId, number } });
    return count > 0;
  }

  private async syncPayments(
    client: Prisma.TransactionClient,
    invoiceId: string,
    payments: InvoicePayment[]
  ): Promise<void> {
    if (payments.length === 0) {
      await client.invoicePayment.deleteMany({ where: { invoiceId } });
      return;
    }

    const paymentIds = payments.map((payment) => payment.id);
    await client.invoicePayment.deleteMany({
      where: {
        invoiceId,
        id: {
          notIn: paymentIds,
        },
      },
    });

    const storedPayments = await client.invoicePayment.findMany({
      where: { invoiceId },
      select: { id: true, amountCents: true, amountMinor: true },
    });
    const storedAmounts = new Map(
      storedPayments.map(({ id, amountMinor, amountCents }) => [
        id,
        moneyAmountFromStorage(amountMinor ?? amountCents),
      ])
    );
    for (const payment of payments) {
      const where = { id: payment.id, invoiceId };
      const metadata = {
        paidAt: payment.paidAt,
        note: payment.note ?? null,
        idempotencyKey: payment.idempotencyKey ?? null,
        receiptChannel: payment.receiptChannel ?? null,
      };
      // Reusing the persisted amount must work after expanded writes are paused.
      if (storedAmounts.get(payment.id) === payment.amountCents) {
        await client.invoicePayment.update({ where, data: metadata });
        continue;
      }
      const data = { ...metadata, ...settlementAmount(payment.amountCents) };
      await client.invoicePayment.upsert({
        where,
        update: data,
        create: { ...where, ...data },
      });
      storedAmounts.set(payment.id, payment.amountCents);
    }
  }

  private async appendCredits(
    client: Prisma.TransactionClient,
    workspaceId: string,
    invoiceId: string,
    credits: InvoiceCreditAdjustment[]
  ): Promise<void> {
    if (credits.length === 0) {
      return;
    }
    const stored = await client.invoiceCreditAdjustment.findMany({
      where: { invoiceId, workspaceId },
      select: { id: true },
    });
    const storedIds = new Set(stored.map(({ id }) => id));
    for (const { amountCents, ...credit } of credits) {
      if (storedIds.has(credit.id)) {
        continue;
      }
      await client.invoiceCreditAdjustment.create({
        data: { ...credit, ...settlementAmount(amountCents), invoiceId, workspaceId },
      });
      storedIds.add(credit.id);
    }
  }
}

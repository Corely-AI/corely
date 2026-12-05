import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { moneyAmountFromStorage, type TaxSourceType } from "@corely/contracts";
import type { Prisma } from "@prisma/client";
import { FilingInvoiceQuery } from "../../../invoices/public";
import { TaxSnapshotRepoPort } from "../../domain/ports";
import type { TaxSnapshotEntity } from "../../domain/entities";
import type { TaxSnapshotPeriodOptions } from "../../domain/ports/tax-snapshot-repo.port";
import { taxSnapshotMoneyColumns } from "./tax-snapshot-money";

const snapshotSelect = {
  id: true,
  tenantId: true,
  sourceType: true,
  sourceId: true,
  jurisdiction: true,
  regime: true,
  roundingMode: true,
  currency: true,
  calculatedAt: true,
  subtotalAmountCents: true,
  taxTotalAmountCents: true,
  totalAmountCents: true,
  subtotalAmountMinor: true,
  taxTotalAmountMinor: true,
  totalAmountMinor: true,
  breakdownJson: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class PrismaTaxSnapshotRepoAdapter extends TaxSnapshotRepoPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly filingInvoices: FilingInvoiceQuery
  ) {
    super();
  }

  /**
   * Lock snapshot - idempotent by (tenantId, sourceType, sourceId)
   */
  async lockSnapshot(
    snapshot: Omit<TaxSnapshotEntity, "id" | "version" | "createdAt" | "updatedAt">
  ): Promise<TaxSnapshotEntity> {
    // Use upsert to ensure idempotency
    const created = await this.prisma.taxSnapshot.upsert({
      where: {
        tenantId_sourceType_sourceId: {
          tenantId: snapshot.tenantId,
          sourceType: snapshot.sourceType,
          sourceId: snapshot.sourceId,
        },
      },
      update: {}, // Don't update if exists (immutable)
      create: {
        tenantId: snapshot.tenantId,
        sourceType: snapshot.sourceType,
        sourceId: snapshot.sourceId,
        jurisdiction: snapshot.jurisdiction,
        regime: snapshot.regime,
        roundingMode: snapshot.roundingMode,
        currency: snapshot.currency,
        calculatedAt: snapshot.calculatedAt,
        ...taxSnapshotMoneyColumns(snapshot),
        breakdownJson: snapshot.breakdownJson,
      },
      select: snapshotSelect,
    });

    return this.toDomain(created);
  }

  async findBySource(
    tenantId: string,
    sourceType: TaxSourceType,
    sourceId: string
  ): Promise<TaxSnapshotEntity | null> {
    const snapshot = await this.prisma.taxSnapshot.findUnique({
      where: {
        tenantId_sourceType_sourceId: { tenantId, sourceType, sourceId },
      },
      select: snapshotSelect,
    });

    return snapshot ? this.toDomain(snapshot) : null;
  }

  async findByPeriod(
    tenantId: string,
    start: Date,
    end: Date,
    sourceType?: TaxSourceType,
    options?: TaxSnapshotPeriodOptions
  ): Promise<TaxSnapshotEntity[]> {
    const currency = options?.currency;
    if (options?.invoiceDateMode === "payment" && sourceType !== "EXPENSE") {
      const income = this.findInvoiceReceiptSnapshots(tenantId, start, end, currency);
      if (sourceType === "INVOICE") {
        return income;
      }
      const [invoices, expenses] = await Promise.all([
        income,
        this.findByPeriod(tenantId, start, end, "EXPENSE", { currency }),
      ]);
      return [...invoices, ...expenses].sort(
        (a, b) => a.calculatedAt.getTime() - b.calculatedAt.getTime()
      );
    }
    const snapshots = await this.prisma.taxSnapshot.findMany({
      where: {
        tenantId,
        calculatedAt: { gte: start, lte: end },
        ...(sourceType ? { sourceType } : {}),
        ...(currency ? { currency: { equals: currency, mode: "insensitive" } } : {}),
      },
      orderBy: { calculatedAt: "asc" },
      select: snapshotSelect,
    });

    const invoiceIds = snapshots
      .filter((snapshot) => snapshot.sourceType === "INVOICE")
      .map((snapshot) => snapshot.sourceId);
    const expenseIds = snapshots
      .filter((snapshot) => snapshot.sourceType === "EXPENSE")
      .map((snapshot) => snapshot.sourceId);

    const [invoices, expenses] = await Promise.all([
      invoiceIds.length > 0
        ? this.prisma.invoice.findMany({
            where: { tenantId, id: { in: invoiceIds } },
            select: {
              id: true,
              billToName: true,
              taxSnapshot: true,
            },
          })
        : Promise.resolve([]),
      expenseIds.length > 0
        ? this.prisma.expense.findMany({
            where: { tenantId, id: { in: expenseIds } },
            select: { id: true, merchantName: true, category: true },
          })
        : Promise.resolve([]),
    ]);

    const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
    const expenseById = new Map(expenses.map((expense) => [expense.id, expense]));

    const mappedSnapshots: TaxSnapshotEntity[] = [];
    for (const snapshot of snapshots) {
      const base = this.toDomain(snapshot);
      if (snapshot.sourceType === "INVOICE") {
        const invoice = invoiceById.get(snapshot.sourceId);
        const vatTreatment = this.resolveInvoiceVatTreatment(invoice?.taxSnapshot);
        mappedSnapshots.push({
          ...base,
          counterparty: invoice?.billToName ?? undefined,
          vatTreatment,
          missingCategory: false,
          missingTaxTreatment: vatTreatment === "unknown",
        });
        continue;
      }

      const expense = expenseById.get(snapshot.sourceId);
      const vatTreatment = base.taxTotalAmountCents > 0 ? "standard" : "unknown";
      const category = expense?.category ?? undefined;
      mappedSnapshots.push({
        ...base,
        counterparty: expense?.merchantName ?? undefined,
        category,
        vatTreatment,
        missingCategory: !category,
        missingTaxTreatment: vatTreatment === "unknown",
      });
    }

    const includeInvoiceFallback = !sourceType || sourceType === "INVOICE";
    if (!includeInvoiceFallback) {
      return mappedSnapshots;
    }

    const missingInvoiceSnapshots = await this.findInlineInvoiceSnapshotFallback(
      tenantId,
      start,
      end,
      new Set(invoiceIds),
      currency
    );

    if (missingInvoiceSnapshots.length === 0) {
      return mappedSnapshots;
    }

    return [...mappedSnapshots, ...missingInvoiceSnapshots].sort(
      (left, right) => left.calculatedAt.getTime() - right.calculatedAt.getTime()
    );
  }

  private async findInvoiceReceiptSnapshots(
    tenantId: string,
    start: Date,
    end: Date,
    currency?: string
  ): Promise<TaxSnapshotEntity[]> {
    const invoices = await this.filingInvoices.listWithPayments(tenantId, start, end, currency);
    if (invoices.length === 0) {
      return [];
    }
    const stored = await this.prisma.taxSnapshot.findMany({
      where: {
        tenantId,
        sourceType: "INVOICE",
        sourceId: { in: invoices.map(({ id }) => id) },
      },
      select: snapshotSelect,
    });
    const byId = new Map(stored.map((snapshot) => [snapshot.sourceId, snapshot]));
    return invoices
      .flatMap((invoice) => {
        const saved = byId.get(invoice.id);
        const snapshot =
          saved && saved.currency.toUpperCase() === invoice.currency.toUpperCase()
            ? this.toDomain(saved)
            : this.mapInlineInvoiceToSnapshotEntity(invoice);
        if (!snapshot) {
          return [];
        }
        const received = this.allocateReceipts(snapshot, invoice.payments, start);
        if (!received) {
          return [];
        }
        const vatTreatment = this.resolveInvoiceVatTreatment(invoice.taxSnapshot);
        return [
          {
            ...snapshot,
            ...received,
            counterparty: invoice.billToName ?? undefined,
            vatTreatment,
            missingCategory: false,
            missingTaxTreatment: vatTreatment === "unknown",
          },
        ];
      })
      .sort((a, b) => a.calculatedAt.getTime() - b.calculatedAt.getTime());
  }

  private allocateReceipts(
    snapshot: TaxSnapshotEntity,
    payments: Array<{ paidAt: Date; amountCents: number }>,
    start: Date
  ) {
    if (snapshot.totalAmountCents <= 0) {
      return null;
    }
    let before = 0n;
    let current = 0n;
    let paidAt: Date | undefined;
    for (const payment of payments) {
      if (payment.amountCents <= 0) {
        continue;
      }
      if (payment.paidAt < start) {
        before += BigInt(payment.amountCents);
      } else {
        current += BigInt(payment.amountCents);
        if (!paidAt || payment.paidAt > paidAt) {
          paidAt = payment.paidAt;
        }
      }
    }

    const gross = BigInt(snapshot.totalAmountCents);
    if (!paidAt || before >= gross) {
      return null;
    }
    const throughDate = before + current < gross ? before + current : gross;
    const subtotal = BigInt(snapshot.subtotalAmountCents);
    // Allocate from the cumulative amount so successive periods sum to the original net.
    const netThrough = (collected: bigint) => (subtotal * collected + gross / 2n) / gross;
    const net = netThrough(throughDate) - netThrough(before);
    const received = throughDate - before;
    return {
      calculatedAt: paidAt,
      subtotalAmountCents: Number(net),
      taxTotalAmountCents: Number(received - net),
      totalAmountCents: Number(received),
    };
  }

  private async findInlineInvoiceSnapshotFallback(
    tenantId: string,
    start: Date,
    end: Date,
    existingInvoiceIds: Set<string>,
    currency?: string
  ): Promise<TaxSnapshotEntity[]> {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenantId,
        ...(currency ? { currency: { equals: currency, mode: "insensitive" } } : {}),
        status: { in: ["ISSUED", "SENT", "PAID"] },
        OR: [
          { invoiceDate: { gte: start, lte: end } },
          { invoiceDate: null, issuedAt: { gte: start, lte: end } },
          { invoiceDate: null, issuedAt: null, createdAt: { gte: start, lte: end } },
        ],
      },
      select: {
        id: true,
        tenantId: true,
        billToName: true,
        currency: true,
        issuedAt: true,
        invoiceDate: true,
        createdAt: true,
        updatedAt: true,
        taxSnapshot: true,
      },
    });
    return invoices
      .filter((invoice) => !existingInvoiceIds.has(invoice.id))
      .map((invoice) => this.mapInlineInvoiceToSnapshotEntity(invoice))
      .filter((snapshot): snapshot is TaxSnapshotEntity => Boolean(snapshot));
  }

  private mapInlineInvoiceToSnapshotEntity(invoice: {
    id: string;
    tenantId: string;
    billToName: string | null;
    currency: string;
    issuedAt: Date | null;
    invoiceDate: Date | null;
    createdAt: Date;
    updatedAt: Date;
    taxSnapshot: unknown;
  }): TaxSnapshotEntity | null {
    if (!invoice.taxSnapshot || typeof invoice.taxSnapshot !== "object") {
      return null;
    }

    const snapshot = invoice.taxSnapshot as Record<string, unknown>;
    const subtotal = this.readNumber(snapshot, "subtotalAmountCents") ?? 0;
    const tax =
      this.readNumber(snapshot, "taxTotalAmountCents") ??
      this.readNumber(snapshot, "totalTaxAmountCents") ??
      0;
    const total = this.readNumber(snapshot, "totalAmountCents") ?? subtotal + tax;

    const calculatedAt = invoice.invoiceDate ?? invoice.issuedAt ?? invoice.createdAt;
    const vatTreatment = this.resolveInvoiceVatTreatment(invoice.taxSnapshot);

    return {
      id: `inline-${invoice.id}`,
      tenantId: invoice.tenantId,
      sourceType: "INVOICE",
      sourceId: invoice.id,
      jurisdiction: "DE",
      regime: "STANDARD_VAT",
      roundingMode: "PER_DOCUMENT",
      currency: invoice.currency,
      calculatedAt,
      subtotalAmountCents: subtotal,
      taxTotalAmountCents: tax,
      totalAmountCents: total,
      breakdownJson: JSON.stringify(invoice.taxSnapshot),
      counterparty: invoice.billToName ?? undefined,
      vatTreatment,
      missingCategory: false,
      missingTaxTreatment: vatTreatment === "unknown",
      version: 1,
      createdAt: invoice.createdAt,
      updatedAt: invoice.updatedAt,
    };
  }

  private readNumber(snapshot: Record<string, unknown>, key: string): number | null {
    const value = snapshot[key];
    return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
  }

  private resolveInvoiceVatTreatment(snapshot: unknown): string {
    if (!snapshot || typeof snapshot !== "object") {
      return "unknown";
    }
    const raw = snapshot as { totalsByKind?: unknown; totalTaxAmountCents?: unknown };
    if (typeof raw.totalTaxAmountCents === "number" && raw.totalTaxAmountCents > 0) {
      return "standard";
    }
    if (
      raw.totalsByKind &&
      typeof raw.totalsByKind === "object" &&
      Object.keys(raw.totalsByKind as Record<string, unknown>).length > 0
    ) {
      return "standard";
    }
    return "unknown";
  }

  private toDomain(
    model: Prisma.TaxSnapshotGetPayload<{ select: typeof snapshotSelect }>
  ): TaxSnapshotEntity {
    return {
      id: model.id,
      tenantId: model.tenantId,
      sourceType: model.sourceType,
      sourceId: model.sourceId,
      jurisdiction: model.jurisdiction,
      regime: model.regime,
      roundingMode: model.roundingMode,
      currency: model.currency,
      calculatedAt: model.calculatedAt,
      subtotalAmountCents: moneyAmountFromStorage(
        model.subtotalAmountMinor ?? model.subtotalAmountCents
      ),
      taxTotalAmountCents: moneyAmountFromStorage(
        model.taxTotalAmountMinor ?? model.taxTotalAmountCents
      ),
      totalAmountCents: moneyAmountFromStorage(model.totalAmountMinor ?? model.totalAmountCents),
      breakdownJson: model.breakdownJson,
      version: model.version,
      createdAt: model.createdAt,
      updatedAt: model.updatedAt,
    };
  }
}

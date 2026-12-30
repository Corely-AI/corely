import { ExpiredFinanceInboxCursor } from "../../../../shared/finance-inbox/finance-inbox-source";
import { readFinanceInboxStoragePage } from "../../../../shared/infrastructure/read-finance-inbox-storage-page";
import {
  moneyAmountFromStorage,
  SubmittedSupplierInvoiceSchema,
  SupplierInvoiceScheduleExceptionsSchema,
  type FinanceInboxItem,
  type SupplierInvoiceScheduleExceptions,
  type SubmittedSupplierInvoice,
} from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import {
  inboxPosition,
  registerDetails,
  type FinanceInboxCandidate,
  type FinanceInboxSourcePage,
} from "../../../../shared/finance-inbox/finance-inbox-source";
import {
  expandedMoneyColumns,
  getPrismaClient,
  moneyStorageColumns,
  PrismaService,
  PrismaExtKvAdapter,
} from "@corely/data";
import { Prisma, type VendorBill } from "@prisma/client";
import type {
  VendorBillRepositoryPort,
  ListVendorBillsResult,
  ListVendorBillsFilters,
} from "../../application/ports/vendor-bill-repository.port";
import { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import type {
  VendorBillLineItem,
  VendorBillTotals,
  BillPayment,
} from "../../domain/purchasing.types";
import {
  ConflictError,
  ValidationError,
  type LocalDate,
  type TransactionContext,
} from "@corely/kernel";

const toPrismaDate = (localDate: LocalDate | null): Date | null =>
  localDate ? new Date(`${localDate}T00:00:00.000Z`) : null;

const workspaceScope = (workspaceId?: string | null): Prisma.VendorBillWhereInput =>
  workspaceId ? { OR: [{ workspaceId: null }, { workspaceId }] } : { workspaceId: null };

const fromPrismaDate = (value: Date | null | undefined): LocalDate | null =>
  value ? (value.toISOString().slice(0, 10) as LocalDate) : null;

function saveAmount(amount: number, storedExpanded?: Prisma.Decimal | null) {
  return storedExpanded?.equals(amount)
    ? moneyStorageColumns(amount)
    : expandedMoneyColumns(amount);
}

function storedTotals(totals: VendorBillTotals, stored?: VendorBill | null) {
  const subtotal = saveAmount(totals.subtotalCents, stored?.subtotalMinor);
  const tax = saveAmount(totals.taxCents, stored?.taxMinor);
  const total = saveAmount(totals.totalCents, stored?.totalMinor);
  const paid = saveAmount(totals.paidCents, stored?.paidMinor);
  const due = saveAmount(totals.dueCents, stored?.dueMinor);
  return {
    subtotalCents: subtotal.legacy,
    subtotalMinor: subtotal.expanded,
    taxCents: tax.legacy,
    taxMinor: tax.expanded,
    totalCents: total.legacy,
    totalMinor: total.expanded,
    paidCents: paid.legacy,
    paidMinor: paid.expanded,
    dueCents: due.legacy,
    dueMinor: due.expanded,
  };
}

function readTotals(bill: VendorBill): VendorBillTotals {
  return {
    subtotalCents: moneyAmountFromStorage(bill.subtotalMinor ?? bill.subtotalCents),
    taxCents: moneyAmountFromStorage(bill.taxMinor ?? bill.taxCents),
    totalCents: moneyAmountFromStorage(bill.totalMinor ?? bill.totalCents),
    paidCents: moneyAmountFromStorage(bill.paidMinor ?? bill.paidCents),
    dueCents: moneyAmountFromStorage(bill.dueMinor ?? bill.dueCents),
  };
}

function storedUnitCost(amount: number, storedExpanded?: Prisma.Decimal | null) {
  const { legacy, expanded } = saveAmount(amount, storedExpanded);
  return { unitCostCents: legacy, unitCostMinor: expanded };
}

@Injectable()
export class PrismaVendorBillRepository implements VendorBillRepositoryPort {
  private readonly extensions: PrismaExtKvAdapter;

  constructor(private readonly prisma: PrismaService) {
    this.extensions = new PrismaExtKvAdapter(prisma);
  }

  private scheduleKey(tenantId: string, workspaceId: string, billId: string) {
    return {
      tenantId,
      moduleId: "purchasing",
      scope: `workspace:${workspaceId}:supplier-invoice-deviations`,
      key: billId,
    };
  }

  async create(tenantId: string, vendorBill: VendorBillAggregate): Promise<void> {
    await this.prisma.$transaction((client) => this.persist(tenantId, vendorBill, client, true));
  }

  async save(
    tenantId: string,
    vendorBill: VendorBillAggregate,
    tx?: TransactionContext
  ): Promise<void> {
    if (tx) {
      return this.persist(tenantId, vendorBill, getPrismaClient(this.prisma, tx), false);
    }
    return this.prisma.$transaction((client) => this.persist(tenantId, vendorBill, client, false));
  }

  async savePaymentReversal(bill: VendorBillAggregate, tx: TransactionContext): Promise<void> {
    // These balances are derived from the existing bill and its persisted payments.
    const paid = moneyStorageColumns(bill.totals.paidCents);
    const due = moneyStorageColumns(bill.totals.dueCents);
    await getPrismaClient(this.prisma, tx).vendorBill.update({
      where: { id: bill.id, tenantId: bill.tenantId, workspaceId: bill.workspaceId },
      data: {
        status: bill.status,
        paidCents: paid.legacy,
        paidMinor: paid.expanded,
        dueCents: due.legacy,
        dueMinor: due.expanded,
        updatedAt: bill.updatedAt,
      },
    });
  }

  private async persist(
    tenantId: string,
    vendorBill: VendorBillAggregate,
    tx: Prisma.TransactionClient,
    isNew: boolean
  ): Promise<void> {
    if (tenantId !== vendorBill.tenantId) {
      throw new Error("Tenant mismatch when saving vendor bill");
    }

    const stored = isNew
      ? null
      : await tx.vendorBill.findUnique({
          where: {
            id: vendorBill.id,
            tenantId,
            workspaceId: vendorBill.workspaceId,
          },
          include: { lines: { select: { id: true, unitCostMinor: true } } },
        });
    const update = {
      billNumber: vendorBill.billNumber,
      internalBillRef: vendorBill.internalBillRef,
      status: vendorBill.status,
      supplierPartyId: vendorBill.supplierPartyId,
      supplierContactPartyId: vendorBill.supplierContactPartyId,
      billDate: toPrismaDate(vendorBill.billDate),
      dueDate: toPrismaDate(vendorBill.dueDate),
      currency: vendorBill.currency,
      amountScale: vendorBill.amountScale,
      pendingWholeDongBasis: vendorBill.pendingWholeDongBasis ? true : null,
      paymentTerms: vendorBill.paymentTerms,
      notes: vendorBill.notes,
      ...storedTotals(vendorBill.totals, stored),
      approvedAt: vendorBill.approvedAt,
      postedAt: vendorBill.postedAt,
      voidedAt: vendorBill.voidedAt,
      purchaseOrderId: vendorBill.purchaseOrderId,
      postedJournalEntryId: vendorBill.postedJournalEntryId,
      possibleDuplicateOfBillId: vendorBill.possibleDuplicateOfBillId,
      duplicateScore: vendorBill.duplicateScore,
      updatedAt: vendorBill.updatedAt,
    };
    const create = {
      ...update,
      id: vendorBill.id,
      tenantId,
      workspaceId: vendorBill.workspaceId,
      createdAt: vendorBill.createdAt,
    };
    if (isNew && vendorBill.workspaceId) {
      await tx.vendorBill.create({ data: create });
    } else if (vendorBill.workspaceId) {
      const { count } = await tx.vendorBill.updateMany({
        where: {
          id: vendorBill.id,
          tenantId,
          workspaceId: vendorBill.workspaceId,
          updatedAt: vendorBill.loadedUpdatedAt,
        },
        data: update,
      });
      if (!count) {
        throw new ConflictError("The bill changed. Refresh it before trying again.");
      }
    } else {
      await tx.vendorBill.upsert({
        where: { id: vendorBill.id, tenantId, workspaceId: null },
        update,
        create,
      });
    }

    await tx.vendorBillLine.deleteMany({ where: { vendorBillId: vendorBill.id } });
    if (vendorBill.lineItems.length) {
      const storedUnitCosts = new Map(
        stored?.lines.map(({ id, unitCostMinor }) => [id, unitCostMinor])
      );
      await tx.vendorBillLine.createMany({
        data: vendorBill.lineItems.map((line) => ({
          id: line.id,
          vendorBillId: vendorBill.id,
          description: line.description,
          quantity: line.quantity,
          ...storedUnitCost(line.unitCostCents, storedUnitCosts.get(line.id)),
          category: line.category,
          glAccountId: line.glAccountId,
          taxCode: line.taxCode,
          sortOrder: line.sortOrder,
        })),
      });
    }
  }

  async createOriginalDraft(
    vendorBill: VendorBillAggregate,
    tx: TransactionContext
  ): Promise<boolean> {
    const { count } = await getPrismaClient(this.prisma, tx).vendorBill.createMany({
      data: {
        id: vendorBill.id,
        tenantId: vendorBill.tenantId,
        workspaceId: vendorBill.workspaceId,
        sourceFilename: vendorBill.sourceFilename,
        status: "DRAFT",
        ...storedTotals(vendorBill.totals),
        createdAt: vendorBill.createdAt,
        updatedAt: vendorBill.updatedAt,
      },
      skipDuplicates: true,
    });
    return count === 1;
  }

  async createSupplierInvoiceDraft(
    bill: VendorBillAggregate,
    tx: TransactionContext,
    details?: SubmittedSupplierInvoice,
    scheduleExceptions?: SupplierInvoiceScheduleExceptions
  ): Promise<boolean> {
    let totals: ReturnType<typeof storedTotals>;
    try {
      totals = storedTotals(bill.totals);
    } catch (error) {
      if (error instanceof ValidationError) {
        const message =
          "The buyer's system cannot save an invoice of this size yet. Contact the buyer.";
        throw new ValidationError(
          message,
          [{ message, members: ["lineItems"] }],
          "wideMoneyUnavailable"
        );
      }
      throw error;
    }
    const client = getPrismaClient(this.prisma, tx);
    const { count } = await client.vendorBill.createMany({
      data: {
        id: bill.id,
        tenantId: bill.tenantId,
        workspaceId: bill.workspaceId,
        supplierPartyId: bill.supplierPartyId,
        purchaseOrderId: bill.purchaseOrderId,
        billNumber: bill.billNumber,
        sourceFilename: bill.sourceFilename,
        supplierInvoiceDetails: details,
        billDate: toPrismaDate(bill.billDate),
        dueDate: toPrismaDate(bill.dueDate),
        currency: bill.currency,
        amountScale: bill.amountScale,
        notes: bill.notes,
        status: "DRAFT",
        ...totals,
        createdAt: bill.createdAt,
        updatedAt: bill.updatedAt,
      },
      skipDuplicates: true,
    });
    if (count === 0) {
      return false;
    }
    await client.vendorBillLine.createMany({
      data: bill.lineItems.map((line) => ({
        id: line.id,
        vendorBillId: bill.id,
        description: line.description,
        quantity: line.quantity,
        ...storedUnitCost(line.unitCostCents),
        sortOrder: line.sortOrder,
      })),
    });
    if (bill.workspaceId && scheduleExceptions?.length && !details) {
      await this.extensions.set(
        {
          ...this.scheduleKey(bill.tenantId, bill.workspaceId, bill.id),
          value: scheduleExceptions,
        },
        tx
      );
    }
    return true;
  }

  async findSupplierInvoiceScheduleExceptions(
    tenantId: string,
    workspaceId: string,
    billId: string,
    tx?: TransactionContext
  ) {
    const entry = await this.extensions.get(this.scheduleKey(tenantId, workspaceId, billId), tx);
    return entry ? SupplierInvoiceScheduleExceptionsSchema.parse(entry.value) : undefined;
  }

  async findSupplierInvoiceDetails(
    tenantId: string,
    workspaceId: string,
    vendorBillId: string,
    tx?: TransactionContext
  ) {
    const bill = await getPrismaClient(this.prisma, tx).vendorBill.findFirst({
      where: { id: vendorBillId, tenantId, workspaceId },
      select: { supplierInvoiceDetails: true },
    });
    const result = SubmittedSupplierInvoiceSchema.safeParse(bill?.supplierInvoiceDetails);
    return result.success ? result.data : undefined;
  }

  async findLatestSupplierInvoiceSubmission({
    tenantId,
    workspaceId,
    supplierPartyId,
    recipient,
    submittedBefore,
    currency,
  }: {
    tenantId: string;
    workspaceId: string;
    supplierPartyId: string;
    recipient: string;
    submittedBefore: Date;
    currency?: string;
  }): Promise<SubmittedSupplierInvoice | null> {
    const bill = await this.prisma.vendorBill.findFirst({
      where: {
        tenantId,
        workspaceId,
        supplierPartyId,
        createdAt: { lt: submittedBefore },
        status: { not: "VOID" },
        supplierInvoiceDetails:
          currency === undefined
            ? { not: Prisma.AnyNull }
            : { path: ["currency"], equals: currency },
        supplierInvoiceRequest: { is: { tenantId, workspaceId, supplierPartyId, recipient } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { supplierInvoiceDetails: true },
    });
    const parsed = SubmittedSupplierInvoiceSchema.safeParse(bill?.supplierInvoiceDetails);
    return parsed.success &&
      parsed.data.supplierPartyId === supplierPartyId &&
      (currency === undefined || parsed.data.currency === currency)
      ? parsed.data
      : null;
  }

  async findByIdForUpdate(
    tenantId: string,
    vendorBillId: string,
    workspaceId: string | null | undefined,
    tx: TransactionContext
  ): Promise<VendorBillAggregate | null> {
    const client = getPrismaClient(this.prisma, tx);
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM commerce."VendorBill"
      WHERE id = ${vendorBillId} AND "tenantId" = ${tenantId}
        AND ("workspaceId" IS NULL OR "workspaceId" = ${workspaceId ?? null})
      FOR UPDATE`;
    return rows.length ? this.findById(tenantId, vendorBillId, workspaceId, tx) : null;
  }

  async findById(
    tenantId: string,
    vendorBillId: string,
    workspaceId?: string | null,
    tx?: TransactionContext
  ): Promise<VendorBillAggregate | null> {
    const data = await getPrismaClient(this.prisma, tx).vendorBill.findFirst({
      where: { id: vendorBillId, tenantId, ...workspaceScope(workspaceId) },
      include: {
        lines: true,
        payments: true,
        supplierInvoiceRequest: { select: { supplierPartyId: true, purchaseOrderId: true } },
      },
    });
    if (!data) {
      return null;
    }

    const lineItems: VendorBillLineItem[] = data.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: line.quantity,
      unitCostCents: moneyAmountFromStorage(line.unitCostMinor ?? line.unitCostCents),
      category: line.category ?? undefined,
      glAccountId: line.glAccountId ?? undefined,
      taxCode: line.taxCode ?? undefined,
      sortOrder: line.sortOrder ?? undefined,
    }));

    const payments: BillPayment[] = data.payments.map((payment) => ({
      id: payment.id,
      vendorBillId: payment.vendorBillId,
      amountCents: moneyAmountFromStorage(payment.amountMinor ?? payment.amountCents),
      currency: payment.currency,
      paymentDate: fromPrismaDate(payment.paymentDate) as LocalDate,
      method: payment.method,
      reference: payment.reference ?? null,
      notes: payment.notes ?? null,
      recordedAt: payment.recordedAt,
      recordedByUserId: payment.recordedByUserId ?? null,
      journalEntryId: payment.journalEntryId ?? null,
      reversedAt: payment.reversedAt ?? null,
      reversalJournalEntryId: payment.reversalJournalEntryId ?? null,
      reversalReason: payment.reversalReason ?? null,
    }));

    return new VendorBillAggregate({
      id: data.id,
      tenantId: data.tenantId,
      workspaceId: data.workspaceId,
      sourceFilename: data.sourceFilename,
      supplierInvoiceOrigin: data.supplierInvoiceRequest,
      billNumber: data.billNumber ?? null,
      internalBillRef: data.internalBillRef ?? null,
      status: data.status,
      supplierPartyId: data.supplierPartyId,
      supplierContactPartyId: data.supplierContactPartyId ?? null,
      billDate: fromPrismaDate(data.billDate),
      dueDate: fromPrismaDate(data.dueDate),
      currency: data.currency,
      amountScale: data.amountScale === 0 ? 0 : null,
      pendingWholeDongBasis: data.pendingWholeDongBasis === true,
      paymentTerms: data.paymentTerms ?? null,
      notes: data.notes ?? null,
      lineItems,
      totals: readTotals(data),
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      approvedAt: data.approvedAt ?? null,
      postedAt: data.postedAt ?? null,
      voidedAt: data.voidedAt ?? null,
      purchaseOrderId: data.purchaseOrderId ?? null,
      postedJournalEntryId: data.postedJournalEntryId ?? null,
      possibleDuplicateOfBillId: data.possibleDuplicateOfBillId ?? null,
      duplicateScore: data.duplicateScore ?? null,
      payments,
    });
  }

  async listFinanceInboxBills(
    tenantId: string,
    workspaceId: string,
    today: string,
    { after, snapshotAt, take, recordId, register }: FinanceInboxSourcePage
  ): Promise<
    Array<
      FinanceInboxCandidate & {
        supplierPartyId: string | null;
        exportableRevision: string | null;
        reviewRevision?: string;
      }
    >
  > {
    const bills = await readFinanceInboxStoragePage(this.prisma, after, async (client) => {
      const anchor = after
        ? await client.vendorBill.findFirst({
            where: { id: after.id, tenantId, workspaceId },
            select: { id: true },
          })
        : null;
      if (after && !anchor) {
        throw new ExpiredFinanceInboxCursor();
      }
      return client.vendorBill.findMany({
        where: {
          tenantId,
          workspaceId,
          createdAt: { lte: snapshotAt },
          id: recordId ?? (anchor ? { not: anchor.id } : undefined),
          OR: register
            ? undefined
            : [
                { status: "DRAFT" },
                {
                  status: { in: ["APPROVED", "POSTED", "PARTIALLY_PAID"] },
                  OR: [{ dueMinor: { gt: 0 } }, { dueMinor: null, dueCents: { gt: 0 } }],
                },
              ],
        },
        orderBy: [{ createdAt: register?.order ?? "desc" }, { id: register?.order ?? "desc" }],
        ...(anchor ? { cursor: anchor } : {}),
        take,
        select: {
          id: true,
          createdAt: true,
          updatedAt: true,
          sourceFilename: true,
          billNumber: true,
          internalBillRef: true,
          supplierPartyId: true,
          billDate: true,
          dueDate: true,
          status: true,
          currency: true,
          amountScale: true,
          totalMinor: true,
          totalCents: true,
          paidMinor: true,
          paidCents: true,
          dueCents: true,
          dueMinor: true,
          createdByUserId: true,
          payments: register
            ? {
                where: { reversedAt: null },
                orderBy: [{ paymentDate: "desc" }, { recordedAt: "desc" }, { id: "desc" }],
                take: 1,
                select: { method: true, paymentDate: true, reference: true },
              }
            : false,
          _count: register ? { select: { payments: true } } : false,
          lines: register
            ? {
                orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                take: 1,
                select: { description: true, category: true },
              }
            : false,
        },
      });
    });
    return bills.map((bill) => {
      const draft = bill.status === "DRAFT";
      const voided = bill.status === "VOID";
      const due = moneyAmountFromStorage(bill.dueMinor ?? bill.dueCents);
      const outstandingMinor = draft || voided || !bill.currency ? null : Math.max(due, 0);
      const incomplete = !bill.supplierPartyId || !bill.billDate || !bill.dueDate || !bill.currency;
      const needsPosting = bill.status === "APPROVED" && bill.amountScale === 0;
      const item: FinanceInboxItem = {
        source: "VENDOR_BILL",
        id: bill.id,
        revision: bill.updatedAt.toISOString(),
        outstandingMinor,
        canRouteDocument: Boolean(bill.sourceFilename),
        label: bill.billNumber ?? bill.internalBillRef ?? bill.sourceFilename,
        counterparty: null,
        date: fromPrismaDate(bill.billDate) ?? bill.createdAt.toISOString().slice(0, 10),
        amountMinor: bill.currency
          ? moneyAmountFromStorage(bill.totalMinor ?? bill.totalCents)
          : null,
        currency: bill.currency,
        amountScale: bill.amountScale ?? 2,
        nextAction: draft
          ? incomplete
            ? "COMPLETE_DRAFT"
            : "REVIEW"
          : needsPosting
            ? "POST_BILL"
            : "RECORD_PAYMENT",
        responsibleRole: draft ? (incomplete ? "OPERATOR" : "REVIEWER") : "FINANCE",
        overdue: bill.dueDate ? bill.dueDate.toISOString().slice(0, 10) < today : null,
        reviewStatus: draft ? "DRAFT" : "APPROVED",
        paymentStatus: draft
          ? "NOT_DUE"
          : moneyAmountFromStorage(bill.paidMinor ?? bill.paidCents) > 0
            ? "PARTIAL"
            : "OUTSTANDING",
        filingStatus: null,
      };
      if (!register) {
        return {
          position: inboxPosition(bill.id, bill.createdAt),
          supplierPartyId: bill.supplierPartyId,
          exportableRevision:
            !draft && bill.supplierPartyId && bill.sourceFilename && bill.currency
              ? bill.updatedAt.toISOString()
              : null,
          item,
        };
      }
      const paid = bill.status === "PAID";
      const latestPayment = bill.payments?.[0];
      const firstLine = bill.lines?.[0];
      return {
        position: inboxPosition(bill.id, bill.createdAt),
        supplierPartyId: bill.supplierPartyId,
        exportableRevision:
          !draft && bill.supplierPartyId && bill.sourceFilename && bill.currency
            ? bill.updatedAt.toISOString()
            : null,
        reviewRevision: bill.updatedAt.toISOString(),
        item: null,
        record: {
          ...item,
          nextAction: paid || voided || (!draft && !due && !needsPosting) ? null : item.nextAction,
          paymentStatus: paid
            ? "SETTLED"
            : voided || (!draft && !due)
              ? "NOT_DUE"
              : item.paymentStatus,
          overdue: !paid && !voided && !draft && Boolean(item.overdue),
          register: registerDetails(bill.createdAt, bill.status, {
            reference: bill.internalBillRef ?? bill.sourceFilename,
            invoiceNumber: bill.billNumber,
            invoiceDate: fromPrismaDate(bill.billDate),
            dueDate: fromPrismaDate(bill.dueDate),
            description: firstLine?.description ?? null,
            category: firstLine?.category ?? null,
            outstandingMinor,
            submittedBy: draft ? null : bill.createdByUserId,
            paymentMethod: latestPayment?.method ?? null,
            paymentDate: latestPayment ? fromPrismaDate(latestPayment.paymentDate) : null,
            paymentReference: latestPayment?.reference ?? null,
            hasDocuments: Boolean(bill.sourceFilename),
            hasPaymentHistory: Boolean(bill._count?.payments),
          }),
        },
      };
    });
  }

  async list(tenantId: string, filters: ListVendorBillsFilters): Promise<ListVendorBillsResult> {
    if (filters.ownedWorkspaceOnly && !filters.workspaceId) {
      return { items: [], nextCursor: null };
    }
    const conditions: Prisma.VendorBillWhereInput[] = [
      filters.ownedWorkspaceOnly
        ? { workspaceId: filters.workspaceId }
        : workspaceScope(filters.workspaceId),
    ];
    const where: Prisma.VendorBillWhereInput = {
      tenantId,
      AND: conditions,
    };
    if (filters.status) {
      where.status = filters.status;
    }
    if (filters.supplierPartyId) {
      where.supplierPartyId = filters.supplierPartyId;
    }
    if (filters.excludeId) {
      where.id = { not: filters.excludeId };
      conditions.push({ status: { not: "VOID" } });
    }
    if (filters.exactBillNumber) {
      where.billNumber = { equals: filters.exactBillNumber, mode: "insensitive" };
    }
    if (filters.sameTotal) {
      const { currency, amountScale, totalCents } = filters.sameTotal;
      where.currency = currency;
      where.amountScale = amountScale;
      const amounts: Prisma.VendorBillWhereInput[] = [{ totalMinor: totalCents }];
      if (totalCents <= 2_147_483_647) {
        amounts.push({ totalMinor: null, totalCents });
      }
      conditions.push({ OR: amounts });
    }
    if (filters.search) {
      where.OR = [
        { billNumber: { contains: filters.search, mode: "insensitive" } },
        { notes: { contains: filters.search, mode: "insensitive" } },
      ];
    }
    if (filters.fromDate || filters.toDate) {
      where.billDate = {
        gte: filters.fromDate ? new Date(`${filters.fromDate}T00:00:00.000Z`) : undefined,
        lte: filters.toDate ? new Date(`${filters.toDate}T23:59:59.999Z`) : undefined,
      };
    }
    if (filters.outstanding) {
      conditions.push({
        status: { in: ["APPROVED", "POSTED", "PARTIALLY_PAID"] },
        OR: [{ dueMinor: { gt: 0 } }, { dueMinor: null, dueCents: { gt: 0 } }],
      });
    }
    if (filters.dueFromDate || filters.dueToDate || filters.dueBeforeDate) {
      where.dueDate = {
        gte: filters.dueFromDate ? new Date(`${filters.dueFromDate}T00:00:00.000Z`) : undefined,
        lte: filters.dueToDate ? new Date(`${filters.dueToDate}T23:59:59.999Z`) : undefined,
        lt: filters.dueBeforeDate ? new Date(`${filters.dueBeforeDate}T00:00:00.000Z`) : undefined,
      };
    }

    const take = filters.pageSize ?? 20;
    const results = await this.prisma.vendorBill.findMany({
      where,
      take,
      skip: filters.cursor ? 1 : 0,
      ...(filters.cursor ? { cursor: { id: filters.cursor } } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      include: { lines: true },
    });

    const items = results.map((row) => {
      const lineItems: VendorBillLineItem[] = row.lines.map((line) => ({
        id: line.id,
        description: line.description,
        quantity: line.quantity,
        unitCostCents: moneyAmountFromStorage(line.unitCostMinor ?? line.unitCostCents),
        category: line.category ?? undefined,
        glAccountId: line.glAccountId ?? undefined,
        taxCode: line.taxCode ?? undefined,
        sortOrder: line.sortOrder ?? undefined,
      }));

      return new VendorBillAggregate({
        id: row.id,
        tenantId: row.tenantId,
        workspaceId: row.workspaceId,
        sourceFilename: row.sourceFilename,
        billNumber: row.billNumber ?? null,
        internalBillRef: row.internalBillRef ?? null,
        status: row.status,
        supplierPartyId: row.supplierPartyId,
        supplierContactPartyId: row.supplierContactPartyId ?? null,
        billDate: fromPrismaDate(row.billDate),
        dueDate: fromPrismaDate(row.dueDate),
        currency: row.currency,
        amountScale: row.amountScale === 0 ? 0 : null,
        pendingWholeDongBasis: row.pendingWholeDongBasis === true,
        paymentTerms: row.paymentTerms ?? null,
        notes: row.notes ?? null,
        lineItems,
        totals: readTotals(row),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        approvedAt: row.approvedAt ?? null,
        postedAt: row.postedAt ?? null,
        voidedAt: row.voidedAt ?? null,
        purchaseOrderId: row.purchaseOrderId ?? null,
        postedJournalEntryId: row.postedJournalEntryId ?? null,
        possibleDuplicateOfBillId: row.possibleDuplicateOfBillId ?? null,
        duplicateScore: row.duplicateScore ?? null,
      });
    });

    const nextCursor = results.length === take ? results[results.length - 1]?.id : null;
    return { items, nextCursor };
  }

  async findBySupplierBillNumber(
    tenantId: string,
    supplierPartyId: string,
    billNumber: string
  ): Promise<VendorBillAggregate | null> {
    const data = await this.prisma.vendorBill.findFirst({
      where: { tenantId, supplierPartyId, billNumber },
    });
    if (!data) {
      return null;
    }
    return new VendorBillAggregate({
      id: data.id,
      tenantId: data.tenantId,
      workspaceId: data.workspaceId,
      sourceFilename: data.sourceFilename,
      billNumber: data.billNumber ?? null,
      internalBillRef: data.internalBillRef ?? null,
      status: data.status,
      supplierPartyId: data.supplierPartyId,
      supplierContactPartyId: data.supplierContactPartyId ?? null,
      billDate: fromPrismaDate(data.billDate),
      dueDate: fromPrismaDate(data.dueDate),
      currency: data.currency,
      amountScale: data.amountScale === 0 ? 0 : null,
      pendingWholeDongBasis: data.pendingWholeDongBasis === true,
      paymentTerms: data.paymentTerms ?? null,
      notes: data.notes ?? null,
      lineItems: [],
      totals: readTotals(data),
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      approvedAt: data.approvedAt ?? null,
      postedAt: data.postedAt ?? null,
      voidedAt: data.voidedAt ?? null,
      purchaseOrderId: data.purchaseOrderId ?? null,
      postedJournalEntryId: data.postedJournalEntryId ?? null,
      possibleDuplicateOfBillId: data.possibleDuplicateOfBillId ?? null,
      duplicateScore: data.duplicateScore ?? null,
    });
  }
}

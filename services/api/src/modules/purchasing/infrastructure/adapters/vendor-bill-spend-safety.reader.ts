import {
  moneyAmountFromStorage,
  SubmittedSupplierInvoiceSchema,
  type SpendHoldReason,
  type SupplierInvoiceDetails,
} from "@corely/contracts";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { SpendOriginalFingerprints } from "../../../documents/spend-originals.public";
import {
  normalizeSpendInvoiceNumber,
  type SpendFacts,
  type SpendScope,
  type SpendSourceReader,
} from "../../../../shared/spend-safety/facts";
import { nearbyDates } from "../../../../shared/spend-safety/merchant-match";
import { PrismaSupplierQueryAdapter } from "./prisma-supplier-query.adapter";
import { VendorBillReviewStoreAdapter } from "./vendor-bill-review-store.adapter";

const select = {
  id: true,
  supplierPartyId: true,
  billNumber: true,
  billDate: true,
  updatedAt: true,
  currency: true,
  amountScale: true,
  totalMinor: true,
  totalCents: true,
  sourceFilename: true,
  supplierInvoiceDetails: true,
  purchaseOrderId: true,
  supplierInvoiceRequest: { select: { completedWithOriginal: true } },
} satisfies Prisma.VendorBillSelect;
type Bill = Prisma.VendorBillGetPayload<{ select: typeof select }>;

const money = (row: Bill) => moneyAmountFromStorage(row.totalMinor ?? row.totalCents);
const scale = (row: Bill) => (row.amountScale === 0 ? 0 : 2);
const approved = {
  in: ["APPROVED", "POSTED", "PARTIALLY_PAID", "PAID"],
} satisfies Prisma.EnumVendorBillStatusFilter;

function beneficiary(details: SupplierInvoiceDetails, bankName?: string) {
  const { payment } = details;
  const normalized = (value: string | undefined) =>
    value?.normalize("NFKC").replace(/\s/g, "").toUpperCase() ?? "";
  if (payment.method === "OTHER") {
    return JSON.stringify([payment.method, normalized(payment.instructions)]);
  }
  return JSON.stringify([
    payment.method,
    normalized(payment.accountHolder),
    normalized(payment.bankCountry),
    normalized(payment.swiftBic),
    normalized(bankName),
    payment.method === "IBAN" ? normalized(payment.iban) : normalized(payment.accountNumber),
    payment.method === "LOCAL" ? normalized(payment.routingCode) : "",
  ]);
}

@Injectable()
export class VendorBillSpendSafetyReader implements SpendSourceReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: SpendOriginalFingerprints,
    private readonly suppliers: PrismaSupplierQueryAdapter,
    private readonly kv: PrismaExtKvAdapter,
    private readonly reviews: VendorBillReviewStoreAdapter
  ) {}

  async find(scope: SpendScope, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).vendorBill.findFirst({
      where: { ...scope, id },
      select,
    });
    if (!row) {
      return null;
    }
    const [hashes, review] = await Promise.all([
      this.documents.find(scope, "BILL", { ids: [id] }, tx),
      this.reviews.get(scope, id, tx),
    ]);
    const reasons: SpendHoldReason[] = [];
    if (
      review.history.some(
        (entry) => entry.action === "REJECT" && entry.billRevision === row.updatedAt.toISOString()
      )
    ) {
      reasons.push("DISPUTED");
    }
    if (
      (row.supplierInvoiceRequest?.completedWithOriginal ||
        (row.sourceFilename && !row.supplierInvoiceRequest)) &&
      !hashes.has(id)
    ) {
      reasons.push("MISSING_EVIDENCE");
    }
    const submission = SubmittedSupplierInvoiceSchema.safeParse(row.supplierInvoiceDetails);
    const paymentBasis = submission.success
      ? beneficiary(submission.data.details, submission.data.bankName)
      : null;
    if (row.supplierInvoiceDetails && !submission.success) {
      reasons.push("MISSING_EVIDENCE");
    }
    if (submission.success) {
      const { currency, netCents, details } = submission.data;
      if (currency !== row.currency) {
        reasons.push("CURRENCY_MISMATCH");
      }
      if (
        BigInt(netCents) + BigInt(details.declaredVatCents ?? 0) !==
        BigInt(money(row)) * (scale(row) === 0 ? 100n : 1n)
      ) {
        reasons.push("TOTAL_MISMATCH");
      }
      const baseline = await this.verifiedBeneficiary(scope, row, tx);
      if (baseline !== paymentBasis) {
        reasons.push("VERIFY_BENEFICIARY");
      }
    }
    return this.facts(scope, row, hashes.get(id), reasons, paymentBasis, tx);
  }

  async candidates(scope: SpendScope, subject: SpendFacts, tx?: TransactionContext) {
    const matching = subject.hashes.length
      ? await this.documents.find(scope, "BILL", { hashes: subject.hashes }, tx)
      : new Map<string, string>();
    const predicates: Prisma.VendorBillWhereInput[] = [];
    if (matching.size) {
      predicates.push({ id: { in: [...matching.keys()] } });
    }
    const client = getPrismaClient(this.prisma, tx);
    const invoice = subject.invoiceNumber && normalizeSpendInvoiceNumber(subject.invoiceNumber);
    if (invoice && (subject.partyId || subject.partyName)) {
      const references = await client.vendorBill.findMany({
        where: {
          ...scope,
          status: approved,
          billNumber: { not: null },
          ...(!subject.partyName && subject.partyId ? { supplierPartyId: subject.partyId } : {}),
        },
        select: { id: true, billNumber: true },
      });
      const ids = references.flatMap(({ id, billNumber }) =>
        billNumber && normalizeSpendInvoiceNumber(billNumber) === invoice ? [id] : []
      );
      if (ids.length) {
        predicates.push({ id: { in: ids } });
      }
    }
    if (subject.date && subject.currency) {
      predicates.push({
        billDate: { in: nearbyDates(subject.date).map((date) => new Date(date)) },
        currency: subject.currency,
      });
    }
    if (!predicates.length) {
      return [];
    }
    const rows = await client.vendorBill.findMany({
      where: {
        ...scope,
        status: approved,
        OR: predicates,
        ...(subject.source.kind === "BILL" ? { id: { not: subject.source.id } } : {}),
      },
      select,
    });
    return Promise.all(
      rows.map((row) => this.facts(scope, row, matching.get(row.id), [], null, tx))
    );
  }

  private async verifiedBeneficiary(scope: SpendScope, row: Bill, tx?: TransactionContext) {
    if (!row.supplierPartyId) {
      return null;
    }
    const previous = await getPrismaClient(this.prisma, tx).vendorBill.findMany({
      where: {
        ...scope,
        id: { not: row.id },
        supplierPartyId: row.supplierPartyId,
        status: approved,
      },
      orderBy: [{ approvedAt: "desc" }, { id: "desc" }],
      select: { supplierInvoiceDetails: true, id: true },
    });
    // The existing draft can proceed only after an authorized reviewer verifies the instructions.
    // Recheck each submitted destination; an unrelated accounting approval is no verification.
    for (const bill of previous) {
      const submitted = SubmittedSupplierInvoiceSchema.safeParse(bill.supplierInvoiceDetails);
      if (submitted.success) {
        const clearance = await this.kv.get(
          {
            tenantId: scope.tenantId,
            moduleId: "purchasing",
            scope: `workspace:${scope.workspaceId}:spend-holds`,
            key: bill.id,
          },
          tx
        );
        if (clearance) {
          return beneficiary(submitted.data.details, submitted.data.bankName);
        }
      }
    }
    return null;
  }

  private async facts(
    scope: SpendScope,
    bill: Bill,
    sha256: string | undefined,
    reasons: SpendHoldReason[],
    paymentBasis: string | null,
    tx?: TransactionContext
  ): Promise<SpendFacts> {
    const submitted = SubmittedSupplierInvoiceSchema.safeParse(bill.supplierInvoiceDetails);
    const supplier = bill.supplierPartyId
      ? await this.suppliers.getSupplierById(scope.tenantId, bill.supplierPartyId, tx)
      : null;
    return {
      source: { kind: "BILL", id: bill.id },
      basis: [
        bill.supplierPartyId,
        bill.purchaseOrderId,
        bill.billNumber,
        bill.billDate,
        bill.currency,
        money(bill),
        scale(bill),
        submitted.success
          ? [
              submitted.data.netCents,
              submitted.data.currency,
              submitted.data.details.declaredVatCents,
              paymentBasis,
            ]
          : null,
      ],
      partyId: bill.supplierPartyId,
      partyName: submitted.success
        ? submitted.data.details.legalName
        : (supplier?.displayName ?? null),
      invoiceNumber: bill.billNumber,
      date: bill.billDate?.toISOString().slice(0, 10) ?? null,
      currency: bill.currency,
      amount: money(bill),
      scale: scale(bill),
      hashes: sha256 ? [sha256] : [],
      reasons,
    };
  }
}

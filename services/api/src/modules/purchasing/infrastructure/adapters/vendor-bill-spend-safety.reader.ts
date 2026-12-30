import { createHash } from "node:crypto";
import {
  moneyAmountFromStorage,
  SubmittedSupplierInvoiceSchema,
  type SpendHoldReason,
  type SupplierInvoiceDetails,
} from "@corely/contracts";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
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

const verification = z.object({ beneficiaryEvidence: z.string() });

function billBasis(
  bill: Bill,
  submitted: z.infer<typeof SubmittedSupplierInvoiceSchema> | null,
  paymentBasis: string | null
) {
  return [
    bill.supplierPartyId,
    bill.purchaseOrderId,
    bill.billNumber,
    bill.billDate,
    bill.currency,
    money(bill),
    scale(bill),
    submitted
      ? [submitted.netCents, submitted.currency, submitted.details.declaredVatCents, paymentBasis]
      : null,
  ];
}

function verificationBasis(
  basis: unknown,
  hashes: string[],
  submitted: z.infer<typeof SubmittedSupplierInvoiceSchema>
) {
  const { legalName, billingAddress, billingEmail } = submitted.details;
  return createHash("sha256")
    .update(
      JSON.stringify([
        basis,
        hashes,
        submitted.supplierPartyId,
        legalName,
        billingAddress,
        billingEmail,
      ])
    )
    .digest("hex");
}

@Injectable()
export class VendorBillSpendSafetyReader implements SpendSourceReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: SpendOriginalFingerprints,
    private readonly suppliers: PrismaSupplierQueryAdapter,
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
      const supplier =
        !subject.partyName && subject.partyId
          ? Prisma.sql`AND "supplierPartyId" = ${subject.partyId}`
          : Prisma.empty;
      // ASCII normalizes identically in PostgreSQL and JavaScript. Keep the Unicode residual
      // for exact JavaScript matching so the database's locale cannot discard a valid reference.
      const references = await client.$queryRaw<{ id: string; billNumber: string }[]>`
        SELECT id, "billNumber"
        FROM "commerce"."VendorBill"
        CROSS JOIN LATERAL (SELECT normalize("billNumber", NFKC) AS reference) normalized
        WHERE "tenantId" = ${scope.tenantId} AND "workspaceId" = ${scope.workspaceId}
          AND status IN ('APPROVED', 'POSTED', 'PARTIALLY_PAID', 'PAID')
          AND "billNumber" IS NOT NULL
          AND (
            octet_length(reference) <> char_length(reference)
            OR regexp_replace(lower(reference COLLATE "C"), '[^a-z0-9]', '', 'g') = ${invoice}
          )
          ${supplier}
      `;
      const ids = references
        .filter(({ billNumber }) => normalizeSpendInvoiceNumber(billNumber) === invoice)
        .map(({ id }) => id);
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
    const client = getPrismaClient(this.prisma, tx);
    const pageSize = 32;
    let after: string | undefined;
    while (true) {
      const previous = await client.vendorBill.findMany({
        where: {
          ...scope,
          id: { not: row.id },
          supplierPartyId: row.supplierPartyId,
          supplierInvoiceDetails: { not: Prisma.DbNull },
          status: approved,
        },
        orderBy: [{ approvedAt: "desc" }, { id: "desc" }],
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        take: pageSize,
        select,
      });
      if (!previous.length) {
        return null;
      }
      const markers = await client.extKv.findMany({
        where: {
          tenantId: scope.tenantId,
          moduleId: "purchasing",
          scope: `workspace:${scope.workspaceId}:spend-holds`,
          key: { in: previous.map(({ id }) => id) },
        },
        select: { key: true, value: true },
      });
      const verified = new Map(
        markers.flatMap(({ key, value }) => {
          const marker = verification.safeParse(value);
          return marker.success ? [[key, marker.data.beneficiaryEvidence] as const] : [];
        })
      );
      if (verified.size) {
        const hashes = await this.documents.find(scope, "BILL", { ids: [...verified.keys()] }, tx);
        for (const bill of previous) {
          const submitted = SubmittedSupplierInvoiceSchema.safeParse(bill.supplierInvoiceDetails);
          if (!verified.has(bill.id) || !submitted.success) {
            continue;
          }
          const payment = beneficiary(submitted.data.details, submitted.data.bankName);
          const sha256 = hashes.get(bill.id);
          const evidence = verificationBasis(
            billBasis(bill, submitted.data, payment),
            sha256 ? [sha256] : [],
            submitted.data
          );
          if (verified.get(bill.id) === evidence) {
            return payment;
          }
        }
      }
      if (previous.length < pageSize) {
        return null;
      }
      after = previous.at(-1)?.id;
    }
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
    const basis = billBasis(bill, submitted.success ? submitted.data : null, paymentBasis);
    const hashes = sha256 ? [sha256] : [];
    return {
      source: { kind: "BILL", id: bill.id },
      basis,
      ...(submitted.success && paymentBasis
        ? { beneficiaryEvidence: verificationBasis(basis, hashes, submitted.data) }
        : {}),
      partyId: bill.supplierPartyId,
      partyName: submitted.success
        ? submitted.data.details.legalName
        : (supplier?.displayName ?? null),
      invoiceNumber: bill.billNumber,
      date: bill.billDate?.toISOString().slice(0, 10) ?? null,
      currency: bill.currency,
      amount: money(bill),
      scale: scale(bill),
      hashes,
      reasons,
    };
  }
}

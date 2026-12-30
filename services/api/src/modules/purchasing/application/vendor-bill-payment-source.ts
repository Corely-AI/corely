import { CurrencyCodeSchema } from "@corely/contracts";
import { Inject, Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import type { FinanceRuleOwnerFacts } from "../../../shared/finance-inbox/finance-rule-owner";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
  type PaymentReconciliationOwner,
  type PaymentSourceLine,
  type PaymentSourceReader,
} from "../../../shared/payment-batches/payment-source";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { WorkspaceExperienceResolverService } from "../../platform/public/workspace-experience";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import {
  VENDOR_BILL_REPO,
  type VendorBillRepositoryPort,
} from "./ports/vendor-bill-repository.port";
import {
  SUPPLIER_QUERY_PORT,
  type SupplierNameQuery,
  type SupplierQueryPort,
} from "./ports/supplier-query.port";

const payable = new Set(["APPROVED", "POSTED", "PARTIALLY_PAID"]);
const pageSize = 25;

@Injectable()
export class VendorBillPaymentSource implements PaymentSourceReader {
  constructor(
    @Inject(VENDOR_BILL_REPO)
    private readonly bills: Pick<
      VendorBillRepositoryPort,
      "list" | "findById" | "findByIdForUpdate"
    >,
    @Inject(SUPPLIER_QUERY_PORT)
    private readonly suppliers: Pick<SupplierQueryPort, "getSupplierById"> & SupplierNameQuery,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly experience: WorkspaceExperienceResolverService
  ) {}

  async canAccess(actor: PaymentBatchActor, tx?: TransactionContext) {
    const [entitled, { permissions }] = await Promise.all([
      this.entitlements.isAppEnabled(actor.tenantId, "purchasing", tx),
      this.permissions.execute(actor, tx),
    ]);
    if (
      !entitled ||
      !["purchasing.read", "purchasing.write"].every(
        (key) =>
          !permissions.denied?.includes(key) &&
          (permissions.allowAll || permissions.allowed?.includes(key))
      )
    ) {
      return false;
    }
    const { capabilities } = await this.experience.resolve({
      tenantId: actor.tenantId,
      userId: actor.userId,
      workspaceId: actor.workspaceId,
      surfaceId: "platform",
    });
    return capabilities["purchasing.purchaseOrders"] === true;
  }

  async list(actor: PaymentBatchActor, cursor?: string) {
    const { items, nextCursor } = await this.bills.list(actor.tenantId, {
      workspaceId: actor.workspaceId,
      ownedWorkspaceOnly: true,
      outstanding: true,
      pageSize,
      cursor,
    });
    const supplierIds = [
      ...new Set(
        items.flatMap(({ supplierPartyId }) => (supplierPartyId ? [supplierPartyId] : []))
      ),
    ];
    const names = await this.suppliers.getSupplierNames(actor.tenantId, supplierIds);
    return {
      lines: items.map((item) =>
        this.project(item, item.supplierPartyId ? names.get(item.supplierPartyId) : undefined)
      ),
      nextCursor: nextCursor ?? null,
    };
  }

  async find(actor: PaymentBatchActor, id: string, tx?: TransactionContext) {
    const bill = await this.bills.findById(actor.tenantId, id, actor.workspaceId, tx);
    if (bill?.workspaceId !== actor.workspaceId) {
      return null;
    }
    return this.projectBill(bill, tx);
  }

  async financeRuleFacts(
    actor: PaymentBatchActor,
    id: string,
    tx: TransactionContext
  ): Promise<FinanceRuleOwnerFacts | null> {
    const bill = await this.bills.findById(actor.tenantId, id, actor.workspaceId, tx);
    if (!bill || bill.workspaceId !== actor.workspaceId) return null;
    const supplier = bill.supplierPartyId
      ? await this.suppliers.getSupplierById(actor.tenantId, bill.supplierPartyId, tx)
      : null;
    if (!supplier || supplier.archivedAt) return null;
    const categories = new Set(bill.lineItems.map(({ category }) => category));
    const category = categories.size === 1 ? ([...categories][0] ?? undefined) : undefined;
    return {
      sample: {
        documentKind: "VENDOR_BILL",
        payer: "SUPPLIER_UNPAID",
        supplierPartyId: bill.supplierPartyId ?? undefined,
        category,
      },
      revision: bill.updatedAt.toISOString(),
      settled: bill.status === "PAID",
      hasPendingReview: bill.status === "DRAFT",
    };
  }

  async reconciliation(
    actor: PaymentBatchActor,
    id: string,
    tx?: TransactionContext
  ): Promise<PaymentReconciliationOwner | null> {
    const bill = await this.bills.findById(actor.tenantId, id, actor.workspaceId, tx);
    if (!bill || bill.workspaceId !== actor.workspaceId) {
      return null;
    }
    const { payee, documentRef, currency, scale } = await this.projectBill(bill, tx);
    if (!currency || scale === null) {
      return null;
    }
    return {
      version: bill.updatedAt.toISOString(),
      payee,
      documentRef: documentRef ?? id,
      currency,
      scale,
      outstandingMinor: bill.status === "VOID" ? 0 : Math.max(0, bill.totals.dueCents),
      settledMinor: bill.totals.paidCents,
      reopened: bill.status === "DRAFT",
      closure: bill.status === "VOID" ? "VOIDED" : null,
      canConfirm: Boolean(payee) && bill.allowsExternalSettlement,
      evidence: bill.payments.map((payment) => ({
        id: payment.id,
        amountMinor: payment.amountCents,
        currency: payment.currency,
        paidOn: payment.paymentDate,
        reversedAt: payment.reversedAt?.toISOString() ?? null,
        reversalReason: payment.reversalReason ?? null,
        method: payment.method,
        reference: payment.reference ?? null,
        note: payment.notes ?? null,
        recordedAt: payment.recordedAt.toISOString(),
        recordedByUserId: payment.recordedByUserId ?? null,
      })),
    };
  }

  async lock(actor: PaymentBatchActor, ids: string[], tx: TransactionContext) {
    for (const id of [...ids].sort()) {
      await this.bills.findByIdForUpdate(actor.tenantId, id, actor.workspaceId, tx);
    }
  }

  private async projectBill(bill: VendorBillAggregate, tx?: TransactionContext) {
    const supplier = bill.supplierPartyId
      ? await this.suppliers.getSupplierById(bill.tenantId, bill.supplierPartyId, tx)
      : null;
    return this.project(bill, supplier?.displayName);
  }

  private project(bill: VendorBillAggregate, supplierName?: string): PaymentSourceLine {
    const payee = supplierName?.trim() || null;
    const amountMinor = Math.max(0, bill.totals.dueCents);
    const canonicalCurrency = CurrencyCodeSchema.safeParse(bill.currency).data;
    const currency = canonicalCurrency === bill.currency ? canonicalCurrency : null;
    const scale = currency ? (bill.amountScale ?? 2) : null;
    const issue = !payable.has(bill.status)
      ? "NOT_APPROVED"
      : !amountMinor
        ? "NO_BALANCE"
        : !currency
          ? "INVALID_CURRENCY"
          : !payee
            ? "MISSING_PAYEE"
            : null;
    return {
      source: { kind: "BILL", id: bill.id },
      ownerRevision: paymentSourceRevision([
        bill.updatedAt,
        bill.status,
        bill.supplierPartyId,
        payee,
        amountMinor,
        bill.currency,
        scale,
      ]),
      payee,
      documentRef: bill.billNumber ?? bill.internalBillRef ?? bill.id,
      amountMinor,
      currency,
      scale,
      dueDate: bill.dueDate,
      issue,
    };
  }
}

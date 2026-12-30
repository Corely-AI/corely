import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  parseLocalDate,
} from "@corely/kernel";
import type { AuditPort, ClockPort, TransactionContext } from "@corely/kernel";
import type { ExtKvPort } from "@corely/data";
import type { FinanceDocumentFields, FinanceDocumentTarget } from "@corely/contracts";
import { randomUUID } from "node:crypto";
import type { FinanceOriginalsPort } from "../../documents/public";
import {
  FinanceRoutingJournal,
  emptyRoutingFields,
  routingMinorUnits,
  routingOwnerAmount,
  type FinanceRoutingActor,
  type FinanceRoutingEvidence,
  type FinanceRoutingFields,
  type FinanceRoutingSourceOwner,
  type FinanceRoutingTargetOwner,
} from "../../../shared/finance-inbox/finance-document-owner";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import type { VendorBillReviewStore } from "./ports/vendor-bill-review-store.port";
import type { SupplierQueryPort } from "./ports/supplier-query.port";
import type { VietnameseVendorBillPosting } from "./vietnamese-vendor-bill-posting";

export class VendorBillDocumentRouting
  implements FinanceRoutingSourceOwner, FinanceRoutingTargetOwner
{
  readonly journal: FinanceRoutingJournal;

  constructor(
    private readonly bills: VendorBillRepositoryPort,
    private readonly suppliers: SupplierQueryPort,
    private readonly reviews: VendorBillReviewStore,
    private readonly originals: FinanceOriginalsPort,
    private readonly audit: AuditPort,
    private readonly clock: ClockPort,
    kv: ExtKvPort,
    private readonly vietnamesePosting: Pick<VietnameseVendorBillPosting, "resolveScope">
  ) {
    this.journal = new FinanceRoutingJournal(kv, "purchasing");
  }

  async assertResolved(
    scope: Pick<FinanceRoutingActor, "tenantId" | "workspaceId">,
    id: string,
    tx?: TransactionContext
  ) {
    const route = await this.journal.state(scope, id, tx);
    if (route && !route.target) {
      throw new ConflictError("Confirm who paid in the Finance Inbox before reviewing this bill");
    }
  }

  async readSource(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    const record = await this.readTarget(actor, id, tx);
    if (!record) {
      throw new NotFoundError("Supplier bill original not found");
    }
    return record;
  }

  async readTarget(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    if (!actor.canReadPurchasing) {
      throw new ForbiddenError("Purchasing read permission required");
    }
    const bill = await this.find(actor, id, tx);
    if (!bill) {
      return null;
    }
    const review = await this.reviews.get(actor, id, tx);
    const editable =
      bill.status === "DRAFT" &&
      !bill.supplierInvoiceOrigin &&
      !bill.purchaseOrderId &&
      !review.history.some(({ action }) => action === "SUBMIT");
    const supplier = bill.supplierPartyId
      ? await this.suppliers.getSupplierById(actor.tenantId, bill.supplierPartyId, tx)
      : null;
    return {
      revision: JSON.stringify([
        bill.updatedAt.toISOString(),
        bill.status,
        review.history.at(-1)?.id,
      ]),
      ownerRevision: bill.updatedAt.toISOString(),
      editable,
      canConfirm: actor.canWritePurchasing,
      fields: {
        ...emptyRoutingFields,
        merchant: supplier?.displayName?.slice(0, 200) ?? null,
        supplierPartyId: supplier?.id ?? null,
        expenseDate: bill.billDate,
        currency: bill.currency,
        amountCents: routingMinorUnits(
          bill.totals.totalCents,
          bill.currency,
          bill.amountScale ?? 2
        ),
      },
    };
  }

  async canCreate(actor: FinanceRoutingActor) {
    return actor.canReadPurchasing && actor.canWritePurchasing;
  }

  async confirmExisting(
    actor: FinanceRoutingActor,
    id: string,
    fields: FinanceRoutingFields,
    tx: TransactionContext
  ) {
    await this.requireEditable(actor, id, tx);
    const bill = await this.find(actor, id, tx);
    if (!bill) {
      throw new NotFoundError("Supplier bill original not found");
    }
    await this.validateSupplier(actor, fields.supplierPartyId, tx);
    const now = this.clock.now();
    const supplierChanged = fields.supplierPartyId !== bill.supplierPartyId;
    const currency = fields.currency;
    const amountScale = bill.amountScale ?? (await this.amountScale(actor, currency, tx));
    if (bill.lineItems.length && bill.currency && currency !== bill.currency) {
      throw new ValidationError(
        "Edit the currency and detailed lines together in the supplier bill"
      );
    }
    if (amountScale === 0 && bill.amountScale !== 0 && bill.lineItems.length) {
      throw new ValidationError("Confirm the whole-đồng basis and lines in the supplier bill");
    }
    if (bill.pendingWholeDongBasis && currency === "VND" && amountScale !== 0) {
      throw new ConflictError(
        "Restore the verified pilot before assigning VND to this imported draft."
      );
    }
    bill.updateHeader(
      {
        supplierPartyId: fields.supplierPartyId,
        ...(fields.details?.businessPurpose ? { notes: fields.details.businessPurpose } : {}),
        ...(supplierChanged ? { supplierContactPartyId: null } : {}),
        billDate: fields.expenseDate ? parseLocalDate(fields.expenseDate) : null,
        currency,
      },
      now
    );
    if (amountScale === 0 && bill.amountScale !== 0) {
      bill.useWholeDong(now);
    }
    if (!bill.lineItems.length) {
      bill.replaceLineItems(this.suggestedLines({ ...fields, currency }, amountScale ?? 2), now);
    }
    await this.bills.save(actor.tenantId, bill, tx);
  }

  async create(
    actor: FinanceRoutingActor,
    fields: FinanceRoutingFields,
    evidence: FinanceRoutingEvidence,
    tx: TransactionContext
  ): Promise<FinanceDocumentTarget> {
    if (!(await this.canCreate(actor))) {
      throw new ForbiddenError("Purchasing write permission required");
    }
    await this.validateSupplier(actor, fields.supplierPartyId, tx);
    const amountScale = await this.amountScale(actor, fields.currency, tx);
    const id = randomUUID();
    const bill = VendorBillAggregate.createDraft({
      id,
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      sourceFilename: evidence.file.filename,
      supplierPartyId: fields.supplierPartyId,
      notes: fields.details?.businessPurpose,
      billDate: fields.expenseDate ? parseLocalDate(fields.expenseDate) : null,
      dueDate: null,
      currency: fields.currency,
      amountScale,
      lineItems: this.suggestedLines(fields, amountScale ?? 2),
      now: this.clock.now(),
    });
    if (!(await this.bills.createOriginalDraft(bill, tx))) {
      throw new ConflictError("The supplier bill draft already exists");
    }
    await this.bills.save(actor.tenantId, bill, tx);
    await this.originals.link(actor, evidence.source, { kind: "VENDOR_BILL", id }, tx);
    return { kind: "VENDOR_BILL", id };
  }

  async retire(actor: FinanceRoutingActor, id: string, tx: TransactionContext) {
    await this.requireEditable(actor, id, tx);
    const bill = await this.find(actor, id, tx);
    if (!bill) {
      throw new NotFoundError("Supplier bill original not found");
    }
    const now = this.clock.now();
    bill.void(now, now);
    await this.bills.save(actor.tenantId, bill, tx);
    await this.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: "purchasing.bill.voided",
        entityType: "VendorBill",
        entityId: id,
        metadata: { workspaceId: actor.workspaceId, reason: "Finance document rerouted" },
      },
      tx
    );
  }

  private async find(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    const bill = tx
      ? await this.bills.findByIdForUpdate(actor.tenantId, id, actor.workspaceId, tx)
      : await this.bills.findById(actor.tenantId, id, actor.workspaceId);
    return bill?.workspaceId === actor.workspaceId && bill.sourceFilename ? bill : null;
  }

  private async requireEditable(actor: FinanceRoutingActor, id: string, tx: TransactionContext) {
    const record = await this.readTarget(actor, id, tx);
    if (!record?.editable || !record.canConfirm) {
      throw new ConflictError("Open the supplier bill to correct it");
    }
  }

  private async validateSupplier(
    actor: FinanceRoutingActor,
    id: string | null,
    tx: TransactionContext
  ) {
    const supplier = id ? await this.suppliers.getSupplierById(actor.tenantId, id, tx) : null;
    if (id && (!supplier || supplier.archivedAt)) {
      throw new ValidationError("Select an active supplier from this workspace");
    }
  }

  private async amountScale(
    actor: FinanceRoutingActor,
    currency: string | null,
    tx: TransactionContext
  ) {
    if (
      currency === "VND" &&
      (await this.vietnamesePosting.resolveScope({ ...actor, transaction: tx }, false))
    ) {
      return 0 as const;
    }
  }

  private suggestedLines(fields: FinanceDocumentFields, amountScale: number) {
    return fields.amountCents && fields.merchant && fields.currency
      ? [
          {
            id: randomUUID(),
            description: fields.merchant,
            quantity: 1,
            unitCostCents: routingOwnerAmount(fields.amountCents, fields.currency, amountScale),
          },
        ]
      : [];
  }
}

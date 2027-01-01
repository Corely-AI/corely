import { createHash, randomUUID } from "node:crypto";
import type {
  ConfirmVendorBillPurposeInput,
  SupplierBillPurposeDefaultInput,
  SupplierCreditCommand,
  SupplierCreditEntry,
  VendorBillTopUpView,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { publishFinanceRuleOwnerEvent } from "../../../shared/finance-inbox/finance-rule-owner";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { activeBillPayments } from "../domain/purchasing.types";
import type { SupplierQueryPort } from "./ports/supplier-query.port";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import type {
  SupplierTopUpActor,
  SupplierTopUpScope,
  SupplierTopUpStore,
  TopUpRecord,
} from "./ports/supplier-top-up-store.port";

type Dependencies = {
  bills: Pick<VendorBillRepositoryPort, "findById" | "findByIdForUpdate" | "save">;
  suppliers: Pick<SupplierQueryPort, "getSupplierById">;
  store: SupplierTopUpStore;
  unitOfWork: UnitOfWorkPort;
  audit: AuditPort;
  clock: ClockPort;
  outbox?: OutboxPort;
};

const emptyRecord = (): TopUpRecord => ({
  version: 0,
  purpose: null,
  confirmedBasis: null,
  sourceReference: null,
  supplierPartyId: null,
  supportingEvidence: null,
  credits: [],
});

const fingerprint = (input: unknown) =>
  createHash("sha256").update(JSON.stringify(input)).digest("hex");

const normalizeReference = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

const billBasis = (bill: VendorBillAggregate) =>
  fingerprint([
    bill.supplierPartyId,
    bill.billNumber,
    bill.billDate,
    bill.dueDate,
    bill.currency,
    bill.amountScale,
    bill.totals.totalCents,
    bill.sourceFilename,
    bill.purchaseOrderId,
    [...bill.lineItems]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(({ description, quantity, unitCostCents }) => [description, quantity, unitCostCents]),
  ]);

export class SupplierTopUps {
  constructor(private readonly deps: Dependencies) {}

  async view(scope: SupplierTopUpScope, billId: string): Promise<VendorBillTopUpView> {
    const bill = this.requireWorkspaceBill(
      scope,
      await this.deps.bills.findById(scope.tenantId, billId, scope.workspaceId)
    );
    const record = (await this.deps.store.getBill(scope, billId)) ?? emptyRecord();
    return this.present(scope, bill, record);
  }

  async hasFinanceRuleCredit(
    scope: SupplierTopUpScope,
    billId: string,
    creditId: string,
    tx: TransactionContext
  ) {
    await this.deps.store.lock(scope, tx);
    const record = await this.deps.store.getBill(scope, billId, tx);
    return record?.credits.some(({ id, reversal }) => id === creditId && !reversal) ?? false;
  }

  /** Caller authorizes the bill through the owning Purchasing read before using this projection. */
  async financeCreditFollowUp(scope: SupplierTopUpScope, billId: string) {
    const bill = await this.deps.bills.findById(scope.tenantId, billId, scope.workspaceId);
    if (!bill || bill.workspaceId !== scope.workspaceId) {
      return null;
    }
    const record = await this.deps.store.getBill(scope, billId);
    if (!record) {
      return null;
    }
    const payments = activeBillPayments(bill.payments);
    const anchor = payments.reduce<string | null>(
      (latest, { paymentDate }) => (!latest || paymentDate > latest ? paymentDate : latest),
      null
    );
    if (!anchor) {
      return null;
    }
    const { followUpCredit, confirmationCurrent } = await this.present(scope, bill, record);
    return {
      anchor,
      active: bill.status !== "VOID" && confirmationCurrent && followUpCredit,
      revision: fingerprint([
        record.version,
        billBasis(bill),
        bill.status,
        payments.map(({ id }) => id).sort(),
      ]),
    };
  }

  async setDefault(
    actor: SupplierTopUpActor,
    supplierId: string,
    input: SupplierBillPurposeDefaultInput
  ) {
    if (!actor.canManage) {
      throw new ForbiddenError("Manage workspace access is required to set supplier defaults");
    }
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.store.lock(actor, tx);
      const supplier = await this.deps.suppliers.getSupplierById(actor.tenantId, supplierId, tx);
      if (!supplier || supplier.archivedAt) {
        throw new NotFoundError("Supplier not found");
      }
      const current = await this.deps.store.supplierDefault(actor, supplierId, tx);
      const inputFingerprint = fingerprint(input);
      if (current?.commandId === input.commandId) {
        if (current.inputFingerprint !== inputFingerprint) {
          throw new ConflictError("This command was already used with different settings");
        }
        return { version: current.version, purpose: current.purpose };
      }
      if ((current?.version ?? 0) !== input.expectedVersion) {
        throw new ConflictError("The supplier default changed. Reload and try again");
      }
      const version = (current?.version ?? 0) + 1;
      await this.deps.store.saveDefault(
        actor,
        supplierId,
        {
          version,
          purpose: input.purpose,
          commandId: input.commandId,
          inputFingerprint,
        },
        tx
      );
      await this.audit(actor, supplierId, "Supplier", "supplier-purpose-changed", tx, {
        purpose: input.purpose,
      });
      return { version, purpose: input.purpose };
    });
  }

  confirmPurpose(actor: SupplierTopUpActor, billId: string, input: ConfirmVendorBillPurposeInput) {
    return this.change(actor, billId, input, async (bill, prior, tx) => {
      if (bill.status !== "DRAFT") {
        throw new ConflictError("Purpose can only be corrected before bill approval");
      }
      const supplierId = bill.supplierPartyId;
      if (
        input.purpose === "BALANCE_TOP_UP" &&
        (!supplierId || !bill.currency || bill.totals.totalCents <= 0)
      ) {
        throw new ValidationError("Enter a supplier, currency and positive expected amount first");
      }
      const oldReference = prior.sourceReference && normalizeReference(prior.sourceReference);
      const newReference =
        input.purpose === "BALANCE_TOP_UP" ? normalizeReference(input.sourceReference) : null;
      if (supplierId && newReference) {
        const owner = await this.deps.store.referenceOwner(
          actor,
          supplierId,
          "bill",
          newReference,
          tx
        );
        if (await this.referenceBlocksBill(actor, bill.id, owner, tx)) {
          throw new ConflictError(
            "This supplier top-up reference is already recorded in this workspace"
          );
        }
        await this.deps.store.saveReferenceOwner(
          actor,
          supplierId,
          "bill",
          newReference,
          bill.id,
          tx
        );
      }
      if (
        prior.supplierPartyId &&
        oldReference &&
        (prior.supplierPartyId !== supplierId || oldReference !== newReference)
      ) {
        await this.deps.store.saveReferenceOwner(
          actor,
          prior.supplierPartyId,
          "bill",
          oldReference,
          null,
          tx
        );
      }
      bill.updatedAt = new Date(
        Math.max(this.deps.clock.now().getTime(), bill.updatedAt.getTime() + 1)
      );
      await this.deps.bills.save(actor.tenantId, bill, tx);
      await this.audit(actor, billId, "VendorBill", "purpose-confirmed", tx, {
        purpose: input.purpose,
      });
      return {
        ...prior,
        purpose: input.purpose,
        confirmedBasis: billBasis(bill),
        supplierPartyId: supplierId,
        sourceReference: input.purpose === "BALANCE_TOP_UP" ? input.sourceReference : null,
        supportingEvidence:
          input.purpose === "BALANCE_TOP_UP" ? input.supportingEvidence : input.reason,
      };
    });
  }

  credit(
    actor: SupplierTopUpActor,
    billId: string,
    input: SupplierCreditCommand,
    transaction?: TransactionContext,
    expectedBillRevision?: string
  ) {
    return this.change(
      actor,
      billId,
      input,
      async (bill, prior, tx) => {
        if (
          prior.purpose !== "BALANCE_TOP_UP" ||
          !bill.supplierPartyId ||
          bill.status === "DRAFT"
        ) {
          throw new ConflictError("Supplier credits require an approved balance top-up");
        }
        const now = this.deps.clock.now().toISOString();
        if (input.action === "REVERSE") {
          const old = prior.credits.find((credit) => credit.id === input.creditId);
          if (!old || old.reversal) {
            throw new ConflictError("Select an active supplier credit to reverse");
          }
          await this.audit(actor, billId, "VendorBill", "credit-reversed", tx, {
            creditId: old.id,
          });
          return {
            ...prior,
            credits: prior.credits.map((credit) =>
              credit.id === old.id
                ? { ...credit, reversal: { reason: input.reason, actorId: actor.userId, at: now } }
                : credit
            ),
          };
        }
        if (bill.status === "VOID") {
          throw new ConflictError("A voided bill cannot receive additional credit evidence");
        }
        if (expectedBillRevision !== undefined) {
          const view = await this.present(actor, bill, prior, tx);
          if (
            bill.updatedAt.toISOString() !== expectedBillRevision ||
            !view.confirmationCurrent ||
            view.creditStatus === "MISMATCHED" ||
            view.currency !== input.currency ||
            view.amountScale !== input.amountScale ||
            input.amountMinor > view.paidMinor - view.matchingCreditMinor
          ) {
            throw new ConflictError(
              "The paid balance or credit record changed. Preview the statement again"
            );
          }
        }
        const reference = normalizeReference(input.externalReference);
        const owner = await this.deps.store.referenceOwner(
          actor,
          bill.supplierPartyId,
          "credit",
          reference,
          tx
        );
        if (
          (owner && owner !== bill.id) ||
          prior.credits.some(
            (credit) =>
              !credit.reversal && normalizeReference(credit.externalReference) === reference
          )
        ) {
          throw new ConflictError("This supplier credit reference is already recorded");
        }
        const entry: SupplierCreditEntry = {
          id: randomUUID(),
          creditDate: input.creditDate,
          externalReference: input.externalReference,
          amountMinor: input.amountMinor,
          amountScale: input.amountScale,
          currency: input.currency,
          supportingEvidence: input.supportingEvidence,
          recordedBy: actor.userId,
          recordedAt: now,
          reversal: null,
        };
        await this.deps.store.saveReferenceOwner(
          actor,
          bill.supplierPartyId,
          "credit",
          reference,
          bill.id,
          tx
        );
        await this.audit(actor, billId, "VendorBill", "credit-recorded", tx, {
          creditId: entry.id,
        });
        if (this.deps.outbox) {
          await publishFinanceRuleOwnerEvent(
            this.deps.outbox,
            actor.tenantId,
            {
              workspaceId: actor.workspaceId,
              actorUserId: actor.userId,
              source: { kind: "BILL", id: billId },
              revision: bill.updatedAt.toISOString(),
              evidenceId: entry.id,
              occurredAt: now,
              event: "CREDIT_RECORDED",
            },
            tx
          );
        }
        return { ...prior, credits: [...prior.credits, entry] };
      },
      transaction
    );
  }

  async assertForApproval(bill: VendorBillAggregate, tx?: TransactionContext) {
    if (!bill.workspaceId || !bill.supplierPartyId) {
      return;
    }
    const scope = { tenantId: bill.tenantId, workspaceId: bill.workspaceId };
    if (tx) {
      await this.deps.store.lock(scope, tx);
    }
    const suggested = await this.deps.store.supplierDefault(scope, bill.supplierPartyId, tx);
    const record = await this.deps.store.getBill(scope, bill.id, tx);
    if (
      (suggested?.purpose || record?.purpose) &&
      (!record?.purpose || record.confirmedBasis !== billBasis(bill))
    ) {
      throw new ConflictError(
        "Confirm the purchase purpose against the current bill before approval"
      );
    }
    const references = new Set([
      bill.billNumber,
      record?.purpose === "BALANCE_TOP_UP" ? record.sourceReference : null,
    ]);
    if (tx) {
      for (const reference of references) {
        if (!reference) {
          continue;
        }
        const owner = await this.deps.store.referenceOwner(
          scope,
          bill.supplierPartyId,
          "bill",
          normalizeReference(reference),
          tx
        );
        if (await this.referenceBlocksBill(scope, bill.id, owner, tx)) {
          throw new ConflictError(
            "This supplier top-up reference is already recorded in this workspace"
          );
        }
      }
    }
  }

  async reserveApprovedBillNumber(bill: VendorBillAggregate, tx?: TransactionContext) {
    if (!tx || bill.status !== "APPROVED" || !bill.workspaceId || !bill.supplierPartyId) {
      return;
    }
    const reference = bill.billNumber && normalizeReference(bill.billNumber);
    if (!reference) {
      return;
    }
    const scope = { tenantId: bill.tenantId, workspaceId: bill.workspaceId };
    const record = await this.deps.store.getBill(scope, bill.id, tx);
    if (record?.purpose === "BALANCE_TOP_UP") {
      await this.deps.store.saveReferenceOwner(
        scope,
        bill.supplierPartyId,
        "bill",
        reference,
        bill.id,
        tx
      );
    }
  }

  private async referenceBlocksBill(
    scope: SupplierTopUpScope,
    billId: string,
    owner: string | null,
    tx: TransactionContext
  ) {
    if (!owner || owner === billId) {
      return false;
    }
    const previous = await this.deps.bills.findById(scope.tenantId, owner, scope.workspaceId, tx);
    return (
      previous?.workspaceId !== scope.workspaceId ||
      previous.status !== "VOID" ||
      previous.totals.paidCents !== 0 ||
      previous.payments.length > 0
    );
  }

  private change(
    actor: SupplierTopUpActor,
    billId: string,
    input: ConfirmVendorBillPurposeInput | SupplierCreditCommand,
    operation: (
      bill: VendorBillAggregate,
      prior: TopUpRecord,
      tx: TransactionContext
    ) => Promise<TopUpRecord>,
    transaction?: TransactionContext
  ) {
    const changeBill = async (tx: TransactionContext) => {
      const bill = this.requireWorkspaceBill(
        actor,
        await this.deps.bills.findByIdForUpdate(actor.tenantId, billId, actor.workspaceId, tx)
      );
      await this.deps.store.lock(actor, tx);
      const digest = fingerprint([actor.userId, input]);
      const replay = await this.deps.store.getReceipt(actor, billId, input.commandId, tx);
      if (replay) {
        if (replay.fingerprint !== digest) {
          throw new ConflictError("This command was already used with different evidence");
        }
        return replay.result;
      }
      const current = (await this.deps.store.getBill(actor, billId, tx)) ?? emptyRecord();
      if (current.version !== input.expectedVersion) {
        throw new ConflictError("The top-up record changed. Reload and try again");
      }
      const changed = await operation(bill, current, tx);
      const updated = { ...changed, version: current.version + 1 };
      const result = await this.present(actor, bill, updated, tx);
      await this.deps.store.saveBill(actor, billId, updated, tx);
      await this.deps.store.saveReceipt(
        actor,
        billId,
        input.commandId,
        { fingerprint: digest, result },
        tx
      );
      return result;
    };
    return transaction
      ? changeBill(transaction)
      : this.deps.unitOfWork.withinTransaction(changeBill);
  }

  private requireWorkspaceBill(scope: SupplierTopUpScope, bill: VendorBillAggregate | null) {
    if (bill?.workspaceId !== scope.workspaceId || bill.tenantId !== scope.tenantId) {
      throw new NotFoundError("Vendor bill not found in this workspace");
    }
    return bill;
  }

  private async present(
    scope: SupplierTopUpScope,
    bill: VendorBillAggregate,
    record: TopUpRecord,
    tx?: TransactionContext
  ): Promise<VendorBillTopUpView> {
    const supplierDefault = bill.supplierPartyId
      ? await this.deps.store.supplierDefault(scope, bill.supplierPartyId, tx)
      : null;
    const currency = bill.currency;
    const amountScale = bill.amountScale ?? 2;
    const expected = BigInt(bill.totals.totalCents);
    let matching = 0n;
    let hasMismatch = false;
    const activeCredits = record.credits.filter((credit) => !credit.reversal);
    for (const credit of activeCredits) {
      const amountAtScale3 = BigInt(credit.amountMinor) * 10n ** BigInt(3 - credit.amountScale);
      const factor = 10n ** BigInt(3 - amountScale);
      if (credit.currency !== currency || amountAtScale3 % factor !== 0n) {
        hasMismatch = true;
      } else {
        matching += amountAtScale3 / factor;
      }
    }
    if (matching > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ValidationError("Total credit exceeds the supported amount range");
    }
    const creditStatus = !activeCredits.length
      ? record.credits.length
        ? "REVERSED"
        : "UNRECORDED"
      : hasMismatch || matching > expected
        ? "MISMATCHED"
        : matching === expected
          ? "MATCHED"
          : "PARTIAL";
    return {
      version: record.version,
      purpose: record.purpose,
      suggestedPurpose: supplierDefault?.purpose ?? "INVOICE",
      supplierDefaultVersion: supplierDefault?.version ?? 0,
      confirmationCurrent: record.confirmedBasis === billBasis(bill),
      sourceReference: record.sourceReference,
      supportingEvidence: record.supportingEvidence,
      totalMinor: bill.totals.totalCents,
      paidMinor: bill.totals.paidCents,
      currency,
      amountScale,
      creditStatus,
      matchingCreditMinor: Number(matching),
      credits: record.credits,
      followUpCredit:
        record.purpose === "BALANCE_TOP_UP" &&
        bill.totals.paidCents > 0 &&
        creditStatus !== "MATCHED",
    };
  }

  private audit(
    actor: SupplierTopUpActor,
    entityId: string,
    entityType: string,
    action: string,
    tx: TransactionContext,
    metadata: Record<string, string>
  ) {
    return this.deps.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        entityId,
        entityType,
        action: `purchasing.top-up.${action}`,
        metadata: { ...metadata, workspaceId: actor.workspaceId },
      },
      tx
    );
  }
}

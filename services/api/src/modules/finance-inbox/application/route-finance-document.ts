import { createHash } from "node:crypto";
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  SurfaceIdSchema,
  type FinanceCliDocumentRoutingRequest,
  type FinanceDocumentRoute,
  type FinanceDocumentRoutingPreview,
  type FinanceDocumentRoutingResult,
  type FinanceDocumentSubmission,
  type FinanceDocumentTarget,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  ValidationError,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import {
  FINANCE_ORIGINALS,
  type FinanceOriginalSource,
  type FinanceOriginalsPort,
} from "../../documents/public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { WorkspaceExperienceResolverService } from "../../platform/public/workspace-experience";
import {
  CLAIM_DOCUMENT_ROUTING,
  COMPANY_EXPENSE_DOCUMENT_ROUTING,
  RECEIPT_DOCUMENT_ROUTING,
} from "../../expenses/public/finance-inbox-readers";
import {
  VENDOR_BILL_DOCUMENT_ROUTING,
  VENDOR_BILL_DOCUMENT_REVIEW,
  type VendorBillDocumentReviewPort,
  type VendorBillDocumentRoutingPort,
} from "../../purchasing/public/finance-inbox-reader";
import type {
  FinanceRoutingActor,
  FinanceRoutingExpenseSubmitOwner,
  FinanceRoutingSourceOwner,
  FinanceRoutingTargetOwner,
  FinanceRoutingSubmitOwner,
} from "../../../shared/finance-inbox/finance-document-owner";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../shared/permissions/effective-permissions";

const targetKind = {
  SUPPLIER_UNPAID: "VENDOR_BILL",
  PERSONAL_PAID: "CLAIM",
  COMPANY_PAID: "EXPENSE",
} as const;
const heldRoutes = ["UNKNOWN", "DISPUTED", "MIXED"] as const;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sameTarget = (left: FinanceDocumentTarget | null, right: FinanceDocumentTarget | null) =>
  left?.kind === right?.kind && left?.id === right?.id;
const expenseFields = ["merchant", "expenseDate", "amountCents", "currency"] as const;

@Injectable()
export class RouteFinanceDocument {
  constructor(
    private readonly workspaceAccess: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly experience: WorkspaceExperienceResolverService,
    @Inject(VENDOR_BILL_DOCUMENT_ROUTING) private readonly bills: VendorBillDocumentRoutingPort,
    @Inject(RECEIPT_DOCUMENT_ROUTING) private readonly receipts: FinanceRoutingSourceOwner,
    @Inject(CLAIM_DOCUMENT_ROUTING)
    private readonly claims: FinanceRoutingTargetOwner & FinanceRoutingSubmitOwner,
    @Inject(COMPANY_EXPENSE_DOCUMENT_ROUTING)
    private readonly expenses: FinanceRoutingTargetOwner & FinanceRoutingExpenseSubmitOwner,
    @Inject(VENDOR_BILL_DOCUMENT_REVIEW)
    private readonly purchasingReview: VendorBillDocumentReviewPort,
    @Inject(FINANCE_ORIGINALS) private readonly originals: FinanceOriginalsPort,
    @Inject(UNIT_OF_WORK) private readonly work: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async preview(
    source: FinanceOriginalSource,
    ctx: UseCaseContext
  ): Promise<FinanceDocumentRoutingPreview> {
    const actor = await this.authorize(ctx);
    const { record, state, target, file, revision, current, locked } = await this.inspect(
      actor,
      source
    );
    const suggested =
      state && !state.target && state.heldSourceRevision === record.revision
        ? state.fields
        : (target?.fields ?? record.fields);
    const availableRoutes =
      locked || !record.canConfirm || (current && !target?.canConfirm)
        ? []
        : await this.routes(actor, source, record.claimantUserId, file);

    return {
      state: locked
        ? "CORRECTION_REQUIRED"
        : state?.target
          ? "ROUTED"
          : state
            ? "HELD"
            : "UNCLASSIFIED",
      payer: state?.payer ?? null,
      target: target || record.submittedExpenseId ? current : null,
      source: source.kind,
      id: source.id,
      revision,
      evidence: { filename: file.filename, mediaType: file.mediaType, sizeBytes: file.sizeBytes },
      suggested,
      missingFields: expenseFields.filter((field) => !suggested[field]),
      availableRoutes,
    };
  }

  async confirm(
    source: FinanceOriginalSource,
    input: FinanceCliDocumentRoutingRequest,
    ctx: UseCaseContext
  ): Promise<FinanceDocumentRoutingResult> {
    const actor = await this.authorize(ctx);
    const owner = this.sourceOwner(source);
    // Acquire the source owner's lock first. Concurrent native commands use the same lock.
    return this.work.withinTransaction(async (tx) => {
      const currentActor = await this.authorize(ctx, tx);
      const item = await this.inspect(currentActor, source, tx);
      const { record, state, target, file, current, revision, locked } = item;
      if (!record.canConfirm) {
        throw new ForbiddenException("Write permission is required for this source document");
      }

      const key = digest([source.kind, source.id, actor.userId, input.idempotencyKey]);
      const fingerprint = digest(input);
      const replay = await owner.journal.replay(currentActor, key, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictError("This routing key was used with different choices");
        }
        if (replay.result.target && !sameTarget(current, replay.result.target)) {
          throw new ConflictError("The route has changed. Open the latest Finance Inbox result");
        }
        if (replay.result.target && !target) {
          throw new ForbiddenException("The selected owner is unavailable");
        }
        return replay.result;
      }

      if (revision !== input.revision) {
        throw new ConflictError("The document or its draft changed. Reload the routing preview");
      }
      if (locked) {
        return {
          state: "CORRECTION_REQUIRED",
          payer: state?.payer ?? null,
          target: target || record.submittedExpenseId ? current : null,
        };
      }
      if (current && !target?.canConfirm) {
        throw new ForbiddenException("Write permission is required for the currently linked draft");
      }
      if (
        !(await this.routes(currentActor, source, record.claimantUserId, file, tx)).includes(
          input.payer
        )
      ) {
        throw new ForbiddenException("This payer choice is unavailable in this workspace");
      }

      const details =
        input.details && Object.keys(input.details).length ? input.details : undefined;
      if (
        details?.claimantUserId &&
        (input.payer !== "PERSONAL_PAID" || details.claimantUserId !== actor.userId)
      ) {
        throw new ForbiddenException("The selected claimant must confirm their own claim");
      }
      if (
        details?.meal &&
        (input.payer !== "COMPANY_PAID" || input.fields.category !== "MEALS_CLIENT_ENTERTAINMENT")
      ) {
        throw new ValidationError(
          "Participant and occasion details require company-paid client meals"
        );
      }
      const fields = { ...input.fields, details };
      const kind =
        input.payer in targetKind ? targetKind[input.payer as keyof typeof targetKind] : null;
      if (!kind && details?.businessPurpose) {
        throw new ValidationError("Choose a payment route before adding a business purpose");
      }
      const keepSourceBill = source.kind === "VENDOR_BILL" && !state?.retiredSource;
      const nativeBill = keepSourceBill ? source.id : null;
      const sameKind = Boolean(current && current.kind === kind);
      if (
        sameKind &&
        current &&
        current.id !== nativeBill &&
        (details || digest(input.fields) !== digest(target?.fields))
      ) {
        throw new ConflictError(
          "Edit details in the existing owner draft, or select a different payer"
        );
      }
      let next = sameKind ? current : null;
      let retiredSource = state?.retiredSource ?? false;
      if (kind === "VENDOR_BILL" && nativeBill) {
        await this.bills.confirmExisting(currentActor, nativeBill, fields, tx);
        next = { kind, id: nativeBill };
      } else if (kind && !sameKind) {
        next = await this.targetOwner(kind).create(currentActor, fields, { source, file }, tx);
      }

      // An original supplier draft can remain held in its owner without creating any other draft.
      // All other changes retire the superseded draft in the same commit as the handoff.
      if (current && !sameTarget(current, next) && (next || current.id !== nativeBill)) {
        await this.targetOwner(current.kind).retire(currentActor, current.id, tx);
        retiredSource ||= current.kind === "VENDOR_BILL" && current.id === nativeBill;
      }
      const result: FinanceDocumentRoutingResult = {
        state: next ? "ROUTED" : "HELD",
        payer: input.payer,
        target: next,
      };
      await owner.journal.save(
        currentActor,
        source.id,
        {
          revision: (state?.revision ?? 0) + 1,
          retiredSource,
          payer: input.payer,
          target: next,
          fields: input.fields,
          heldSourceRevision: next ? undefined : record.revision,
        },
        key,
        { fingerprint, result },
        tx
      );
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "finance.document-routed",
          entityType: source.kind === "VENDOR_BILL" ? "VendorBill" : "ExpenseReceiptDraft",
          entityId: source.id,
          metadata: {
            workspaceId: actor.workspaceId,
            payer: input.payer,
            previousTarget: current,
            target: next,
          },
        },
        tx
      );
      return result;
    });
  }

  async submit(
    source: FinanceOriginalSource,
    input: FinanceDocumentSubmission,
    ctx: UseCaseContext
  ) {
    const actor = await this.authorize(ctx);
    const { state, target, record, locked, revision } = await this.inspect(actor, source);
    if (state?.target?.kind === "EXPENSE") {
      return this.submitCompanyExpense(source, input, ctx);
    }
    if (!record.canConfirm || (target && !target.canConfirm)) {
      throw new ForbiddenException("Write permission is required for the source and owning draft");
    }
    if (!state?.target || !target || locked || revision !== input.revision) {
      throw new ConflictError("Preview the active routed draft before submitting it for review");
    }
    const selected = state.target;
    if (selected.kind === "VENDOR_BILL") {
      if (!target.ownerRevision) {
        throw new ConflictError("Preview the supplier bill before submitting it for review");
      }
      await this.purchasingReview.decide(
        actor,
        selected.id,
        {
          action: "SUBMIT",
          billRevision: target.ownerRevision,
        },
        input.idempotencyKey
      );
    } else {
      await this.claims.submit(actor, selected.id, target.revision, input.idempotencyKey);
    }
    return { state: "SUBMITTED" as const, payer: state.payer, target: selected };
  }

  private async submitCompanyExpense(
    source: FinanceOriginalSource,
    input: FinanceDocumentSubmission,
    ctx: UseCaseContext
  ) {
    return this.work.withinTransaction(async (tx) => {
      const actor = await this.authorize(ctx, tx);
      const { record, state, target, locked, revision } = await this.inspect(actor, source, tx);
      if (!record.canConfirm || !(await this.expenses.canCreate(actor, tx))) {
        throw new ForbiddenException(
          "Write permission is required for the source and owning draft"
        );
      }
      if (state?.target?.kind !== "EXPENSE") {
        throw new ConflictError("Preview the active routed draft before submitting it for review");
      }
      const journal = this.sourceOwner(source).journal;
      const key = digest([source.kind, source.id, actor.userId, input.idempotencyKey]);
      const fingerprint = digest(input.revision);
      const replay = await journal.submissionReplay(actor, key, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint || !sameTarget(state.target, replay.result.target)) {
          throw new ConflictError(
            "This submission key was used with a different revision or draft"
          );
        }
        return replay.result;
      }
      if (!target?.canConfirm || locked || revision !== input.revision) {
        throw new ConflictError("Preview the active routed draft before submitting it for review");
      }
      await this.expenses.submit(actor, state.target.id, target.revision, tx);
      const result = { state: "SUBMITTED" as const, payer: state.payer, target: state.target };
      await journal.saveSubmissionReplay(actor, key, { fingerprint, result }, tx);
      return result;
    });
  }

  async original(source: FinanceOriginalSource, ctx: UseCaseContext) {
    const actor = await this.authorize(ctx);
    await this.sourceOwner(source).readSource(actor, source.id);
    const original = await this.originals.downloadSource(actor, source);
    if (!original) {
      throw new NotFoundException("Document original not found");
    }
    return original;
  }

  async sourceForTarget(target: FinanceDocumentTarget, ctx: UseCaseContext) {
    const actor = await this.authorize(ctx);
    const record = await this.targetOwner(target.kind).readTarget(actor, target.id);
    const source = record && (await this.originals.sourceForTarget(actor, target));
    if (!source) {
      throw new NotFoundException("Document original not found");
    }
    await this.sourceOwner(source).readSource(actor, source.id);
    return source;
  }

  async expenseOriginal(id: string, ctx: UseCaseContext) {
    const actor = await this.authorize(ctx);
    const expense = await this.expenses.readTarget(actor, id);
    const original = expense && (await this.originals.downloadExpense(actor, id));
    if (!original) {
      throw new NotFoundException("Document original not found");
    }
    return original;
  }

  private async inspect(
    actor: FinanceRoutingActor,
    source: FinanceOriginalSource,
    tx?: TransactionContext
  ) {
    const owner = this.sourceOwner(source);
    const record = await owner.readSource(actor, source.id, tx);
    const [state, file] = await Promise.all([
      owner.journal.state(actor, source.id, tx),
      this.originals.describe(actor, source, tx),
    ]);
    if (!file) {
      throw new NotFoundException("Document original not found");
    }
    const originalBill = source.kind === "VENDOR_BILL" && !state?.retiredSource;
    const current: FinanceDocumentTarget | null =
      state?.target ??
      (originalBill
        ? { kind: "VENDOR_BILL", id: source.id }
        : record.submittedExpenseId
          ? { kind: "EXPENSE", id: record.submittedExpenseId }
          : null);
    let target: typeof record | null = null;
    if (originalBill && current?.kind === "VENDOR_BILL" && current.id === source.id) {
      target = record;
    } else if (current && !record.submittedExpenseId) {
      try {
        target = await this.targetOwner(current.kind).readTarget(actor, current.id, tx);
      } catch (error) {
        if (!(error instanceof ForbiddenException || error instanceof ForbiddenError)) {
          throw error;
        }
      }
    }
    const locked = Boolean(
      (!record.editable && !state?.retiredSource) || (current && !target?.editable)
    );
    const revision = digest([
      actor.tenantId,
      actor.workspaceId,
      source.kind,
      source.id,
      record.revision,
      state?.revision,
      target?.revision,
    ]);
    return { record, state, target, file, current, revision, locked };
  }

  private async routes(
    actor: FinanceRoutingActor,
    source: FinanceOriginalSource,
    claimantUserId: string | null | undefined,
    file: { sizeBytes: number; mediaType: string },
    tx?: TransactionContext
  ): Promise<FinanceDocumentRoute[]> {
    const routes: FinanceDocumentRoute[] = [...heldRoutes];
    if (await this.bills.canCreate(actor, tx)) {
      routes.unshift("SUPPLIER_UNPAID");
    }
    if (await this.expenses.canCreate(actor, tx)) {
      routes.unshift("COMPANY_PAID");
    }
    if (
      (source.kind === "VENDOR_BILL" || claimantUserId === actor.userId) &&
      file.sizeBytes <= MAX_EXPENSE_CLAIM_RECEIPT_BYTES &&
      ["application/pdf", "image/jpeg", "image/png"].includes(file.mediaType) &&
      (await this.claims.canCreate(actor, tx))
    ) {
      routes.unshift("PERSONAL_PAID");
    }
    return routes;
  }

  private sourceOwner(source: FinanceOriginalSource) {
    return source.kind === "VENDOR_BILL" ? this.bills : this.receipts;
  }

  private targetOwner(kind: FinanceDocumentTarget["kind"]): FinanceRoutingTargetOwner {
    return { VENDOR_BILL: this.bills, CLAIM: this.claims, EXPENSE: this.expenses }[kind];
  }

  private async authorize(
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<FinanceRoutingActor> {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Select an authorized workspace");
    }
    const actor = { tenantId, workspaceId, userId, tenantAdminRoleId };
    const ownership = await this.workspaceAccess.execute(actor);
    const { permissions } = await this.permissions.execute(ctx, tx);
    const grants = computeEffectivePermissionSet([
      ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
      ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
    ]);
    const experience = await this.experience.resolve({
      ...actor,
      surfaceId: SurfaceIdSchema.catch("platform").parse(ctx.surfaceId),
    });
    const purchases =
      experience.entitlement.isAppEnabled("purchasing") &&
      experience.capabilities["purchasing.purchaseOrders"];
    const expenses = experience.entitlement.isAppEnabled("expenses");
    return {
      ...actor,
      canReviewReceipts: Boolean(ownership.canManage),
      canReadPurchasing: purchases && hasPermission(grants, "purchasing.read"),
      canWritePurchasing: purchases && hasPermission(grants, "purchasing.write"),
      canReadExpenses: expenses && hasPermission(grants, "expenses.read"),
      canWriteExpenses: expenses && hasPermission(grants, "expenses.write"),
    };
  }
}

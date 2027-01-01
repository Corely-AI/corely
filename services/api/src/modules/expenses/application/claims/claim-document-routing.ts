import { ForbiddenException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  ExpenseClaimDraftSchema,
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  type FinanceDocumentTarget,
} from "@corely/contracts";
import {
  ConflictError,
  ValidationError,
  type ClockPort,
  type TransactionContext,
} from "@corely/kernel";
import type { StaffOperationsLookup } from "../../../people/public";
import type { FinanceOriginalsPort } from "../../../documents/public";
import {
  emptyRoutingFields,
  type FinanceRoutingActor,
  type FinanceRoutingEvidence,
  type FinanceRoutingFields,
  type FinanceRoutingSubmitOwner,
  type FinanceRoutingTargetOwner,
} from "../../../../shared/finance-inbox/finance-document-owner";
import { addReceipt, withdrawClaim } from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimAccessService } from "./claim-access.service";
import type { ClaimCommandsService } from "./claim-commands.service";
import type { ExpenseClaimRepository } from "./claim-repository.port";
import { receiptOwner, type ExpenseClaimsUseCase } from "./expense-claims.usecase";
import { isVisible } from "./claim-views";

export class ClaimDocumentRouting implements FinanceRoutingTargetOwner, FinanceRoutingSubmitOwner {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    private readonly claims: ExpenseClaimsUseCase,
    private readonly commands: ClaimCommandsService,
    private readonly originals: FinanceOriginalsPort,
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    private readonly clock: ClockPort
  ) {}

  async canCreate(actor: FinanceRoutingActor, tx?: TransactionContext) {
    try {
      const auth = await this.access.require(actor, EXPENSE_CLAIM_PERMISSIONS.submit, tx);
      return Boolean(await this.staff.forAccount(auth.scope, auth.userId, tx));
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async readTarget(actor: FinanceRoutingActor, id: string, tx?: TransactionContext) {
    const auth = await this.access.authorize(actor, tx);
    if (tx) {
      await this.repo.lock(auth.scope, tx);
    }
    const claim = await this.repo.get(auth.scope, id, tx);
    if (!claim || !isVisible(claim, auth)) {
      return null;
    }
    const owns = claim.claimantUserId === auth.userId;
    const staff = owns ? await this.staff.forAccount(auth.scope, auth.userId, tx) : null;
    const canConfirm = Boolean(
      staff?.id === claim.staffId && auth.can(EXPENSE_CLAIM_PERMISSIONS.submit)
    );
    const draft = owns ? claim.draft : claim.submissions.at(-1)?.facts;
    return {
      revision: String(claim.version),
      editable:
        claim.status === "DRAFT" && !claim.submissions.length && !claim.exportedLines.length,
      canConfirm,
      fields: {
        ...emptyRoutingFields,
        merchant: draft?.merchant || null,
        expenseDate: draft?.expenseDate ?? null,
        amountCents: draft?.amountCents ?? null,
        currency: draft?.currency ?? null,
        category: draft?.category ?? null,
      },
    };
  }

  async create(
    actor: FinanceRoutingActor,
    fields: FinanceRoutingFields,
    evidence: FinanceRoutingEvidence,
    tx: TransactionContext
  ): Promise<FinanceDocumentTarget> {
    const auth = await this.access.require(actor, EXPENSE_CLAIM_PERMISSIONS.submit, tx);
    await this.repo.lock(auth.scope, tx);
    const { file, source } = evidence;
    if (
      file.sizeBytes > MAX_EXPENSE_CLAIM_RECEIPT_BYTES ||
      !["application/pdf", "image/jpeg", "image/png"].includes(file.mediaType)
    ) {
      throw new ValidationError("Claims accept PDF, PNG or JPEG originals up to 3 MB");
    }
    const draft = ExpenseClaimDraftSchema.safeParse({
      merchant: fields.merchant ?? "",
      expenseDate: fields.expenseDate,
      amountCents: fields.amountCents,
      currency: fields.currency,
      category: fields.category,
      purpose: fields.details?.businessPurpose ?? "",
      paidPersonally: true,
    });
    if (!draft.success) {
      throw new ValidationError("Enter valid claim fields, including a supported currency");
    }
    const now = this.clock.now().toISOString();
    const initial = await this.claims.newDraft(draft.data, auth, actor, now, tx);
    const receiptId = randomUUID();
    const claim = addReceipt(
      initial,
      {
        id: receiptId,
        name: file.filename,
        mediaType: file.mediaType,
        size: file.sizeBytes,
        sha256: file.sha256,
        addedAt: now,
      },
      now
    );
    await this.originals.link(
      actor,
      source,
      { kind: "RECEIPT", id: receiptOwner(auth.scope, claim.id, receiptId).receiptId },
      tx
    );
    await this.originals.link(actor, source, { kind: "CLAIM", id: claim.id }, tx);
    await this.repo.save(auth.scope, { ...claim, routedDocument: true }, tx);
    await this.commands.recordChange("created", claim, auth, actor, tx);
    return { kind: "CLAIM", id: claim.id };
  }

  async submit(actor: FinanceRoutingActor, id: string, revision: string, key: string) {
    await this.claims.submit(id, { version: Number(revision) }, key, actor);
  }

  async retire(actor: FinanceRoutingActor, id: string, tx: TransactionContext) {
    const auth = await this.access.require(actor, EXPENSE_CLAIM_PERMISSIONS.submit, tx);
    const record = await this.readTarget(actor, id, tx);
    const claim = await this.repo.get(auth.scope, id, tx);
    if (!record?.editable || !record.canConfirm || !claim) {
      throw new ConflictError("Open the claim to correct it");
    }
    const withdrawn = withdrawClaim(claim, this.clock.now().toISOString());
    await this.repo.save(auth.scope, withdrawn, tx);
    await this.commands.recordChange("withdrawn", withdrawn, auth, actor, tx);
  }
}

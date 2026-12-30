import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  type ClearSpendHold,
  ExpenseClaimCurrencySchema,
  ExpenseMealParticipantsRequiredCode,
  currencyMinorUnitDigits,
  isExpenseMealCategory,
  type ExpenseReceiptDraft,
  type ExpenseReceiptDraftFields,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  parseLocalDate,
  type AuditPort,
  type LoggerPort,
  type UnitOfWorkPort,
  type TransactionContext,
} from "@corely/kernel";
import type { SpendSafetyService } from "../../spend-safety/public";
import type { ReceiptSpendSafetyReader } from "../infrastructure/adapters/receipt-spend-safety.reader";
import type { ExpenseReceiptDocumentsPort } from "../../documents/public";
import {
  describeReceiptAttachment,
  matchesReceiptAttachment,
  type InboundAttachment,
} from "../../../shared/inbound-email/receipt-attachment";
import type {
  ExpenseReceiptDraftStore,
  ReceiptActor,
  ReceiptWorkspace,
} from "./expense-receipt-draft-store";
import { EMAILED_EXPENSE_PREFIX } from "../domain/emailed-expense";

import type { FinanceRoutingState } from "../../../shared/finance-inbox/finance-document-owner";

const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const personalPattern = /^([a-z0-9-]{1,39})\+([0-9a-f]{24})$/;
const blankFields: ExpenseReceiptDraftFields = {
  merchant: null,
  expenseDate: null,
  amountCents: null,
  currency: null,
  category: null,
};

export type ReceiptSubmission = {
  id: string;
  merchant: string;
  issuedAt: Date;
  amountCents: number;
  currency: string;
  category: string;
  companyCapture?: true;
};
type IncomingEmail = { id: string; to: string[]; attachments: InboundAttachment[] };
export type ReceiptUpload = {
  fileName: string;
  companyCapture?: true;
  contentType: string;
  bytes: Buffer;
  idempotencyKey: string;
};

type Deps = {
  safety?: SpendSafetyService;
  spendReceipts?: Pick<ReceiptSpendSafetyReader, "forSubmission">;
  store: ExpenseReceiptDraftStore;
  unitOfWork: UnitOfWorkPort;
  documents: ExpenseReceiptDocumentsPort;
  audit: AuditPort;
  log: LoggerPort;
  domain?: string;
  secret?: string;
  tenantForWorkspace: (workspaceId: string) => Promise<string | null>;
  workspaceForSlug: (slug: string) => Promise<ReceiptWorkspace | null>;
  canClaim: (scope: ReceiptWorkspace, userId: string) => Promise<boolean>;
  requireMealParticipants?: (scope: ReceiptWorkspace, tx?: TransactionContext) => Promise<boolean>;
  validateMealCustomer?: (
    actor: ReceiptActor,
    customerId: string,
    tx: TransactionContext
  ) => Promise<void>;
  download: (emailId: string, attachmentId: string) => Promise<Buffer | null>;
  routingState?: (
    actor: ReceiptActor,
    id: string,
    tx: TransactionContext
  ) => Promise<FinanceRoutingState | null>;
  submit: (actor: ReceiptActor, input: ReceiptSubmission, tx: TransactionContext) => Promise<void>;
};

export class ExpenseReceiptEmail {
  constructor(private readonly deps: Deps) {}

  async settings(actor: ReceiptActor, slug?: string) {
    const address = this.sharedAddress(slug);
    const enabled = await this.deps.store.enabled(actor);
    const personal = enabled && actor.canWrite && this.personal(actor);
    return {
      available: Boolean(address),
      enabled,
      address,
      personalAddress:
        personal && (await this.deps.store.userForToken(actor, personal.token)) === actor.userId
          ? personal.address
          : null,
      canManage: actor.canReview,
      canForward: actor.canWrite,
      requireMealParticipants:
        actor.canWrite && ((await this.deps.requireMealParticipants?.(actor)) ?? false),
    };
  }

  async setEnabled(actor: ReceiptActor, slug: string | undefined, enabled: boolean) {
    if (!actor.canReview) {
      throw new ForbiddenError("Workspace administrator required");
    }
    if (enabled && !this.sharedAddress(slug)) {
      throw new ValidationError(
        "Expense email receiving needs a configured domain and workspace address"
      );
    }
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.store.setEnabled(actor, enabled, tx);
      await this.audit(actor, "expense.receipt-email.settings-updated", actor.workspaceId, tx, {
        enabled,
      });
    });
    return this.settings(actor, slug);
  }

  async enablePersonal(actor: ReceiptActor, slug?: string) {
    const personal = this.personal(actor);
    if (!actor.canWrite || !personal || !(await this.deps.store.enabled(actor))) {
      throw new ForbiddenError("Personal receipt forwarding is unavailable");
    }
    await this.deps.store.bindToken(actor, personal.token, actor.userId);
    return this.settings(actor, slug);
  }

  async list(actor: ReceiptActor, after?: string, pageSize?: number) {
    const { items, nextCursor } = await this.deps.store.list(actor, after, pageSize);
    return {
      items: items.map(({ companyReceipt: _privateEvidence, ...draft }) => draft),
      nextCursor,
      canReview: actor.canReview,
    };
  }

  async get(actor: ReceiptActor, id: string) {
    const draft = await this.deps.store.find(actor, id);
    const visible = this.requireVisible(actor, draft);
    if (visible.claimantUserId === actor.userId) {
      return visible;
    }
    const { companyReceipt: _privateEvidence, ...shared } = visible;
    return shared;
  }

  async safety(actor: ReceiptActor, id: string) {
    this.requireSafetyVisible(actor, await this.deps.store.find(actor, id));
    if (!this.deps.safety) {
      throw new NotFoundError("Receipt not found");
    }
    const review = await this.deps.safety.inspect({ kind: "RECEIPT", id }, actor);
    const canReview = actor.canWrite && actor.canReview;
    return {
      ...review,
      canClear: review.canClear && canReview,
      clearance: canReview ? review.clearance : null,
    };
  }

  async clearSafety(actor: ReceiptActor, id: string, input: ClearSpendHold) {
    const { safety } = this.deps;
    if (!actor.canWrite || !actor.canReview || !safety) {
      throw new ForbiddenError("Only an authorized receipt reviewer can clear a hold.");
    }
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      this.requireSafetyVisible(actor, await this.deps.store.lock(actor, id, tx));
      return safety.clear({ kind: "RECEIPT", id }, actor, input, tx);
    });
  }

  async requestSafetyReview(actor: ReceiptActor, id: string) {
    const { safety } = this.deps;
    if (!actor.canWrite || !safety) {
      throw new ForbiddenError("Expense write permission is required to request review");
    }
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      const draft = this.requireVisible(actor, await this.deps.store.lock(actor, id, tx));
      if (draft.claimantUserId !== actor.userId) {
        throw new ForbiddenError("Only the claimant can request review of this receipt");
      }
      if (draft.submittedExpenseId) {
        throw new ConflictError("This expense has already been submitted");
      }
      const source = { kind: "RECEIPT" as const, id };
      const review = await safety.inspectLocked(source, actor, tx);
      if (!review.canClear) {
        throw new ConflictError("This receipt has no hold that a reviewer can clear");
      }
      if (draft.spendReviewRequested) {
        return draft;
      }
      const next = { ...draft, spendReviewRequested: true };
      await this.deps.store.save(actor, next, tx);
      await this.audit(actor, "expense.receipt-email.spend-review-requested", id, tx, {
        revision: review.revision,
      });
      return next;
    });
  }

  async original(actor: ReceiptActor, id: string) {
    await this.get(actor, id);
    const original = await this.deps.documents.downloadUrl({ ...actor, receiptId: id });
    if (!original) {
      throw new NotFoundError("Receipt original not found");
    }
    return original;
  }

  async assign(actor: ReceiptActor, id: string, userId: string) {
    if (!actor.canReview || !actor.canWrite || !(await this.deps.canClaim(actor, userId))) {
      throw new ForbiddenError("An authorized reviewer must select a current expense claimant");
    }
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      const draft = this.requireVisible(actor, await this.deps.store.lock(actor, id, tx));
      const route = await this.deps.routingState?.(actor, id, tx);
      if (draft.submittedExpenseId || draft.claimantUserId || route?.target) {
        throw new ValidationError("This receipt is already assigned");
      }
      const assigned = { ...draft, claimantUserId: userId };
      await this.deps.store.save(actor, assigned, tx);
      await this.audit(actor, "expense.receipt-email.assigned", id, tx, { claimantUserId: userId });
      return assigned;
    });
  }

  async update(
    actor: ReceiptActor,
    id: string,
    fields: ExpenseReceiptDraftFields,
    submit: boolean
  ) {
    if (!actor.canWrite) {
      throw new ForbiddenError("Expense write permission required");
    }
    const result = await this.deps.unitOfWork.withinTransaction(async (tx) => {
      const draft = this.requireVisible(actor, await this.deps.store.lock(actor, id, tx));
      if (draft.claimantUserId !== actor.userId) {
        throw new ForbiddenError("Only the claimant can edit and submit this receipt");
      }
      if (draft.submittedExpenseId) {
        if (submit) {
          return draft;
        }
        throw new ValidationError("This expense has already been submitted");
      }
      if (await this.deps.routingState?.(actor, id, tx)) {
        throw new ConflictError("Continue with this document in the Finance Inbox");
      }
      if (
        fields.amountScale !== undefined &&
        (!fields.currency || fields.amountScale !== currencyMinorUnitDigits(fields.currency))
      ) {
        throw new ValidationError("The receipt amount scale must match its currency");
      }
      const { amountScale: _previousAmountScale, ...previous } = draft;
      const next = { ...previous, ...fields, spendReviewRequested: false };
      const companyReceipt = next.companyReceipt;
      if (companyReceipt) {
        const { paymentMethod, businessPurpose, mealDetails } = companyReceipt;
        if (
          (mealDetails && !isExpenseMealCategory(next.category)) ||
          (mealDetails?.customerPartyId && next.category !== "MEALS_CLIENT_ENTERTAINMENT")
        ) {
          throw new ValidationError(
            "Meal details are only available for the relevant meal category"
          );
        }
        if (mealDetails?.customerPartyId) {
          await this.deps.validateMealCustomer?.(actor, mealDetails.customerPartyId, tx);
        }
        if (submit) {
          if (!paymentMethod || !businessPurpose) {
            throw new ValidationError("Confirm who paid and enter a business purpose");
          }
          if (!ExpenseClaimCurrencySchema.safeParse(next.currency).success) {
            throw new ValidationError("Choose a supported currency");
          }
          if (
            isExpenseMealCategory(next.category) &&
            !mealDetails?.participants &&
            (await this.deps.requireMealParticipants?.(actor, tx))
          ) {
            throw new ValidationError(
              "Add the meal participants required by this workspace",
              undefined,
              ExpenseMealParticipantsRequiredCode
            );
          }
        }
      }
      if (submit) {
        const { merchant, expenseDate, amountCents, currency, category } = next;
        if (!merchant || !expenseDate || !amountCents || !currency || !category) {
          throw new ValidationError(
            "Complete the merchant, date, amount, currency and category before submitting"
          );
        }
        if (this.deps.safety && this.deps.spendReceipts) {
          const facts = await this.deps.spendReceipts.forSubmission(actor, next, tx);
          const source = { kind: "RECEIPT" as const, id };
          try {
            await this.deps.safety.assertClear(source, actor, tx, facts);
          } catch (error) {
            if (!(error instanceof ConflictError)) {
              throw error;
            }
            const review = await this.deps.safety.inspect(source, actor, tx, facts);
            next.spendReviewRequested = review.canClear;
            await this.deps.store.save(actor, next, tx);
            return error;
          }
        }
        const issuedAt = new Date(`${parseLocalDate(expenseDate)}T00:00:00.000Z`);
        await this.deps.submit(
          actor,
          {
            id,
            merchant,
            issuedAt,
            amountCents,
            currency,
            category,
            ...(companyReceipt ? { companyCapture: true as const } : {}),
          },
          tx
        );
        next.submittedExpenseId = id;
      }
      await this.deps.store.save(actor, next, tx);
      return next;
    });
    if (result instanceof ConflictError) {
      throw result;
    }
    return result;
  }

  /** Adds a receipt the signed-in member supplies directly. It becomes their own draft. */
  async upload(actor: ReceiptActor, input: ReceiptUpload): Promise<ExpenseReceiptDraft> {
    if (!actor.canWrite) {
      throw new ForbiddenError("Expense write permission required");
    }
    const file = describeReceiptAttachment(
      { id: "upload", filename: input.fileName, content_type: input.contentType },
      "receipt"
    );
    if (!file || !input.bytes.length || !matchesReceiptAttachment(file.contentType, input.bytes)) {
      throw new ValidationError("Upload a PDF, JPEG or PNG receipt whose contents match its type");
    }
    if (input.bytes.length > EXPENSE_RECEIPT_UPLOAD_MAX_BYTES) {
      throw new ValidationError(
        `Upload a receipt of at most ${EXPENSE_RECEIPT_UPLOAD_MAX_BYTES} bytes`
      );
    }
    // The key and the contents identify one upload. A retry returns the draft it already made.
    const contents = createHash("sha256").update(input.bytes).digest("hex");
    const id =
      EMAILED_EXPENSE_PREFIX +
      createHash("sha256")
        .update(
          JSON.stringify([
            actor.tenantId,
            actor.workspaceId,
            "upload",
            actor.userId,
            input.idempotencyKey,
            contents,
            ...(input.companyCapture ? ["company-capture"] : []),
          ])
        )
        .digest("hex");
    const existing = await this.deps.store.find(actor, id);
    if (existing) {
      return this.requireVisible(actor, existing);
    }
    const owner = { tenantId: actor.tenantId, workspaceId: actor.workspaceId, receiptId: id };
    // Overlapping retries share this receipt ID. Each stages under its own attempt, so cleaning
    // up one attempt cannot remove the original another attempt registers.
    const attemptId = randomUUID();
    const discardAttempt = () =>
      this.deps.documents.discardUnregisteredAttempt(owner, attemptId).catch(() => {
        this.deps.log.warn("Expense receipt upload cleanup failed", {
          workspaceId: actor.workspaceId,
          receiptId: id,
        });
      });
    const document = await this.deps.documents.stage(
      owner,
      { ...file, bytes: input.bytes },
      attemptId
    );
    let created = false;
    try {
      await this.deps.unitOfWork.withinTransaction(async (tx) => {
        created = await this.deps.store.create(
          actor,
          {
            ...blankFields,
            ...(input.companyCapture
              ? { companyReceipt: { paymentMethod: null, businessPurpose: "" } }
              : {}),
            id,
            filename: file.filename,
            receivedAt: new Date().toISOString(),
            claimantUserId: actor.userId,
            submittedExpenseId: null,
          },
          tx
        );
        if (created) {
          await this.deps.documents.register(owner, document, tx);
          await this.audit(actor, "expense.receipt.uploaded", id, tx, {
            contentType: file.contentType,
            sizeBytes: input.bytes.length,
          });
        }
      });
    } catch (error) {
      await discardAttempt();
      throw error;
    }
    if (!created) {
      // Another attempt recorded this receipt first. Its original stays; this copy is unused.
      await discardAttempt();
    }
    return this.requireVisible(actor, await this.deps.store.find(actor, id));
  }

  async receive(email: IncomingEmail): Promise<boolean> {
    const routes = new Map<string, { scope: ReceiptWorkspace; claimants: Set<string> }>();
    for (const recipient of new Set(email.to.map((address) => address.trim().toLowerCase()))) {
      const route = await this.resolveRecipient(recipient);
      if (!route) {
        continue;
      }
      const { scope, claimant } = route;
      const entry = routes.get(scope.workspaceId) ?? { scope, claimants: new Set<string>() };
      if (claimant) {
        entry.claimants.add(claimant);
      }
      routes.set(scope.workspaceId, entry);
    }
    if (routes.size !== 1) {
      return true;
    }
    const [route] = routes.values();
    if (!(await this.deps.store.enabled(route.scope))) {
      return true;
    }
    const [first] = route.claimants;
    const claimant = route.claimants.size === 1 ? first : null;
    let succeeded = true;
    for (const attachment of email.attachments) {
      try {
        await this.importAttachment(route.scope, email.id, attachment, claimant);
      } catch {
        succeeded = false;
        this.deps.log.warn("Expense receipt attachment import failed", {
          workspaceId: route.scope.workspaceId,
          emailId: email.id,
          attachmentId: attachment.id,
        });
      }
    }
    return succeeded;
  }

  private async importAttachment(
    scope: ReceiptWorkspace,
    emailId: string,
    attachment: InboundAttachment,
    claimantUserId: string | null
  ) {
    const file = describeReceiptAttachment(attachment, "receipt");
    if (!file) {
      return;
    }
    const id =
      EMAILED_EXPENSE_PREFIX +
      createHash("sha256")
        .update(JSON.stringify([scope.tenantId, scope.workspaceId, emailId, attachment.id]))
        .digest("hex");
    if (await this.deps.store.find(scope, id)) {
      return;
    }
    const bytes = await this.deps.download(emailId, attachment.id);
    if (!bytes || !matchesReceiptAttachment(file.contentType, bytes)) {
      this.deps.log.info("Expense receipt rejected", { emailId, attachmentId: attachment.id });
      return;
    }
    const owner = { ...scope, receiptId: id };
    const document = await this.deps.documents.stage(owner, { ...file, bytes });
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      if (
        (await this.deps.store.enabled(scope, tx)) &&
        (await this.deps.store.create(
          scope,
          {
            ...blankFields,
            id,
            filename: file.filename,
            receivedAt: new Date().toISOString(),
            claimantUserId,
            submittedExpenseId: null,
          },
          tx
        ))
      ) {
        await this.deps.documents.register(owner, document, tx);
      }
    });
  }

  private async resolveRecipient(recipient: string) {
    const [local, domain, ...extra] = recipient.split("@");
    if (!this.deps.domain || domain !== this.deps.domain || extra.length) {
      return null;
    }
    const personal = personalPattern.exec(local);
    if (personal) {
      const [, workspaceId, token] = personal;
      const tenantId = await this.deps.tenantForWorkspace(workspaceId);
      if (!tenantId) {
        return null;
      }
      const scope = { tenantId, workspaceId };
      const claimant = await this.deps.store.userForToken(scope, token);
      if (
        !claimant ||
        this.personal({ ...scope, userId: claimant })?.token !== token ||
        !(await this.deps.canClaim(scope, claimant))
      ) {
        return null;
      }
      return { scope, claimant };
    }
    const scope = slugPattern.test(local) ? await this.deps.workspaceForSlug(local) : null;
    return scope ? { scope, claimant: null } : null;
  }

  private sharedAddress(slug?: string) {
    return slug && slugPattern.test(slug) && this.deps.domain && this.deps.secret
      ? `${slug}@${this.deps.domain}`
      : null;
  }

  private personal(scope: ReceiptWorkspace & { userId: string }) {
    const { domain, secret } = this.deps;
    if (!domain || !secret || !/^[a-z0-9-]{1,39}$/.test(scope.workspaceId)) {
      return null;
    }
    const token = createHmac("sha256", secret)
      .update(JSON.stringify([scope.tenantId, scope.workspaceId, scope.userId]))
      .digest("hex")
      .slice(0, 24);
    return { token, address: `${scope.workspaceId}+${token}@${domain}` };
  }

  private requireSafetyVisible(actor: ReceiptActor, draft: ExpenseReceiptDraft | null) {
    if (draft?.spendReviewRequested && actor.canReview && actor.canWrite) {
      return draft;
    }
    return this.requireVisible(actor, draft);
  }

  private requireVisible(actor: ReceiptActor, draft: ExpenseReceiptDraft | null) {
    if (
      !draft ||
      (draft.claimantUserId !== actor.userId &&
        !(actor.canReview && (!draft.claimantUserId || draft.submittedExpenseId)))
    ) {
      throw new NotFoundError("Receipt draft not found");
    }
    return draft;
  }

  private audit(
    actor: ReceiptActor,
    action: string,
    entityId: string,
    tx: TransactionContext,
    metadata: Record<string, unknown>
  ) {
    return this.deps.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action,
        entityType: "ExpenseReceipt",
        entityId,
        metadata: { ...metadata, workspaceId: actor.workspaceId },
      },
      tx
    );
  }
}

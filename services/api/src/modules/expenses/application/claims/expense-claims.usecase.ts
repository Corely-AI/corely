import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  AddExpenseClaimReceiptSchema,
  CreateExpenseClaimSchema,
  ExpenseClaimListQuerySchema,
  ExpenseMealParticipantsRequiredCode,
  isExpenseMealCategory,
  ExpenseClaimVersionSchema,
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  SubmitExpenseClaimDraftSchema,
  UpdateExpenseClaimSchema,
  type ExpenseClaim,
  type ExpenseClaimDraft,
  type ExpenseClaimOptions,
  type ExpenseClaimPage,
  type ExpenseClaimReceipt,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  type ExpenseReceiptDocumentsPort,
} from "../../../documents/public";
import { StaffOperationsLookup } from "../../../people/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  describeReceiptAttachment,
  matchesReceiptAttachment,
} from "../../../../shared/inbound-email/receipt-attachment";
import {
  ClaimRuleError,
  addReceipt,
  assertCanAddReceipt,
  assertVersion,
  findReceipt,
  recallClaim,
  removeReceipt,
  submitClaim,
  updateDraft,
  withdrawClaim,
  type ExpenseClaimRecord,
} from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { MealCustomerService } from "../meal-customer.service";
import { ClaimAccessService, type ClaimAuthorization } from "./claim-access.service";
import { ClaimAllocationService } from "./claim-allocation.service";
import { ClaimCommandsService, type ClaimCommand } from "./claim-commands.service";
import { requireClaimIdempotencyKey, toHttpError } from "./claim-errors";
import { ExpenseClaimRepository, type ClaimScope } from "./claim-repository.port";
import { ClaimRoutingService } from "./claim-routing.service";
import { isVisible, summarizeClaim } from "./claim-views";
import { ReceiptReaderPort } from "./receipt-reader.port";

const PAGE_SIZE = 25;
const {
  submit: SUBMIT,
  review: REVIEW,
  settings: SETTINGS,
  bookkeeping: BOOKKEEPING,
} = EXPENSE_CLAIM_PERMISSIONS;

const VIEWS = {
  own: { permission: SUBMIT, kind: "claimant" },
  review: { permission: REVIEW, kind: "reviewer" },
  bookkeeping: { permission: BOOKKEEPING, kind: "bookkeeper" },
} as const;

type Change = (
  claim: ExpenseClaimRecord,
  now: string,
  auth: ClaimAuthorization,
  tx: TransactionContext
) => ExpenseClaimRecord | Promise<ExpenseClaimRecord>;
type Command = Omit<ClaimCommand, "permission">;

export const receiptOwner = (scope: ClaimScope, claimId: string, receiptId: string) => ({
  ...scope,
  receiptId: `claim-${claimId}-${receiptId}`,
});

@Injectable()
export class ExpenseClaimsUseCase {
  private readonly logger = new Logger(ExpenseClaimsUseCase.name);

  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    private readonly allocations: ClaimAllocationService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    @Inject(EXPENSE_RECEIPT_DOCUMENTS) private readonly documents: ExpenseReceiptDocumentsPort,
    private readonly commands: ClaimCommandsService,
    private readonly routing: ClaimRoutingService,
    private readonly reader: ReceiptReaderPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(MealCustomerService)
    private readonly mealCustomers: Pick<MealCustomerService, "assertReferenceAllowed">
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<ExpenseClaimPage> {
    const {
      view,
      status,
      open,
      page,
      pageSize = PAGE_SIZE,
    } = ExpenseClaimListQuerySchema.parse(query);
    const { permission, kind } = VIEWS[view];
    const auth = await this.access.require(ctx, permission);
    const { items, total } = await this.repo.list(auth.scope, {
      audience: { kind, userId: auth.userId },
      status,
      open: kind === "bookkeeper" ? open : undefined,
      page,
      pageSize,
    });
    return {
      items: items.map((claim) => summarizeClaim(claim, auth)),
      total,
      page,
      pageSize,
      access: {
        canSubmit: auth.can(SUBMIT),
        canReview: auth.can(REVIEW),
        canConfigure: auth.can(SETTINGS),
        canBookkeep: auth.can(BOOKKEEPING),
      },
    };
  }

  /** Choices for the claim form, such as the cost dimensions the employee can pick from. */
  async options(ctx: UseCaseContext): Promise<ExpenseClaimOptions> {
    const { scope, assistantEnabled } = await this.access.require(ctx, SUBMIT);
    const [allocations, settings] = await Promise.all([
      this.allocations.options(scope.workspaceId),
      this.repo.settings(scope),
    ]);
    return {
      allocations,
      limits: settings?.limits ?? [],
      receiptReading: assistantEnabled && this.reader.source !== null,
      requireMealParticipants: settings?.requireMealParticipants ?? false,
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<ExpenseClaim> {
    const auth = await this.access.authorize(ctx);
    return this.commands.present(await this.visible(auth, id), auth);
  }

  async create(raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { draft } = CreateExpenseClaimSchema.parse(raw);
    const command: Command = { action: "created", id: null, input: { draft }, key, ctx };
    return this.run(command, async (auth, now, tx) => {
      return this.newDraft(draft, auth, ctx, now, tx);
    });
  }

  async update(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, draft } = UpdateExpenseClaimSchema.parse(raw);
    const command: Command = { action: "updated", id, input: { version, draft }, key, ctx };
    return this.change(command, version, async (claim, now, auth, tx) => {
      await this.mealCustomers.assertReferenceAllowed(draft.mealDetails?.customerPartyId, ctx, tx);
      await this.allocations.resolve(auth.scope.workspaceId, draft.allocation, false);
      return updateDraft(claim, draft, now);
    });
  }

  async submit(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = ExpenseClaimVersionSchema.parse(raw);
    const command: Command = { action: "submitted", id, input: { version }, key, ctx };
    return this.change(command, version, async (claim, now, auth, tx) => {
      const { scope } = auth;
      const { amountCents, currency, category, mealDetails } = SubmitExpenseClaimDraftSchema.parse(
        claim.draft
      );
      if (
        isExpenseMealCategory(category) &&
        !mealDetails?.participants &&
        (await this.repo.settings(scope, tx))?.requireMealParticipants
      ) {
        throw new BadRequestException({
          code: ExpenseMealParticipantsRequiredCode,
          message: "Add the meal participants required by this workspace",
        });
      }
      await this.mealCustomers.assertReferenceAllowed(mealDetails?.customerPartyId, ctx, tx);
      const facts = { amountCents: amountCents ?? 0, currency };
      const route = await this.routing.route(scope, claim.claimantUserId, facts, tx);
      const allocationLabels = await this.allocations.resolve(
        scope.workspaceId,
        claim.draft.allocation,
        true
      );
      return submitClaim(claim, { ...route, allocationLabels }, now);
    });
  }

  async recall(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = ExpenseClaimVersionSchema.parse(raw);
    const command: Command = { action: "recalled", id, input: { version }, key, ctx };
    return this.change(command, version, recallClaim);
  }

  async withdraw(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = ExpenseClaimVersionSchema.parse(raw);
    const command: Command = { action: "withdrawn", id, input: { version }, key, ctx };
    return this.change(command, version, withdrawClaim);
  }

  async addReceipt(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const idempotencyKey = requireClaimIdempotencyKey(key);
    const { version, name, mediaType, base64 } = AddExpenseClaimReceiptSchema.parse(raw);
    const bytes = Buffer.from(base64, "base64");
    const file = describeReceiptAttachment(
      { id: "receipt", filename: name, content_type: mediaType },
      "receipt"
    );
    if (
      !file ||
      bytes.length > MAX_EXPENSE_CLAIM_RECEIPT_BYTES ||
      !matchesReceiptAttachment(file.contentType, bytes)
    ) {
      throw new BadRequestException("Choose a PDF, PNG or JPEG receipt up to 3 MB");
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const receipt: ExpenseClaimReceipt = {
      id: randomUUID(),
      name: file.filename,
      mediaType: file.contentType,
      size: bytes.length,
      sha256,
      addedAt: this.clock.now().toISOString(),
    };

    // Upload before taking the workspace lock. A retry or a stale version skips the upload and
    // gets its answer from the transaction below.
    const caller = await this.access.require(ctx, SUBMIT);
    const current = await this.owned(caller, id);
    const owner = receiptOwner(caller.scope, id, receipt.id);
    let attemptedUpload = false;
    let registered = false;
    try {
      let staged: Awaited<ReturnType<ExpenseReceiptDocumentsPort["stage"]>> | null = null;
      if (current.version === version) {
        assertCanAddReceipt(current, sha256);
        attemptedUpload = true;
        staged = await this.documents.stage(owner, { ...file, bytes });
      }

      const input = { version, name, mediaType, sha256 };
      const result = await this.run(
        { action: "receipt-added", id, input, key: idempotencyKey, ctx },
        async (auth, now, tx) => {
          const claim = await this.owned(auth, id, tx);
          assertVersion(claim, version);
          if (!staged) {
            throw new ClaimRuleError("stale_version");
          }
          const next = addReceipt(claim, receipt, now);
          await this.documents.register(owner, staged, tx);
          return next;
        }
      );
      registered = result.receipts.some(({ id: receiptId }) => receiptId === receipt.id);
      return result;
    } catch (error) {
      throw toHttpError(error);
    } finally {
      if (attemptedUpload && !registered) {
        try {
          await this.documents.discardUnregistered(owner);
        } catch {
          this.logger.warn(`Could not discard unregistered claim receipt ${receipt.id}`);
        }
      }
    }
  }

  async removeReceipt(
    id: string,
    receiptId: string,
    raw: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { version } = ExpenseClaimVersionSchema.parse(raw);
    const input = { version, receiptId };
    return this.change({ action: "receipt-removed", id, input, key, ctx }, version, (claim, now) =>
      removeReceipt(claim, receiptId, now)
    );
  }

  async receiptUrl(id: string, receiptId: string, ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx);
    const claim = await this.visible(auth, id);
    const receipt = findReceipt(claim, receiptId, claim.claimantUserId === auth.userId);
    const original =
      receipt && (await this.documents.downloadUrl(receiptOwner(auth.scope, id, receipt.id)));
    if (!original) {
      throw new NotFoundException("Receipt not found");
    }
    return { url: original.url };
  }

  private change(command: Command & { id: string | null }, version: number, apply: Change) {
    return this.run(command, async (auth, now, tx) => {
      const claim = await this.owned(auth, command.id ?? "", tx);
      assertVersion(claim, version);
      return apply(claim, now, auth, tx);
    });
  }

  private run(command: Command, work: Parameters<ClaimCommandsService["run"]>[1]) {
    return this.commands.run({ ...command, permission: SUBMIT }, work);
  }

  async newDraft(
    draft: ExpenseClaimDraft,
    auth: ClaimAuthorization,
    ctx: UseCaseContext,
    now: string,
    tx: TransactionContext
  ): Promise<ExpenseClaimRecord> {
    const staff = await this.activeStaff(auth, tx);
    await this.mealCustomers.assertReferenceAllowed(draft.mealDetails?.customerPartyId, ctx, tx);
    await this.allocations.resolve(auth.scope.workspaceId, draft.allocation, false);
    return {
      id: randomUUID(),
      claimantUserId: auth.userId,
      staffId: staff.id,
      employeeName: staff.displayName,
      status: "DRAFT",
      version: 1,
      draft,
      receipts: [],
      submissions: [],
      history: [],
      approval: null,
      reimbursements: [],
      exportedLines: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  private async activeStaff(auth: ClaimAuthorization, tx?: TransactionContext) {
    const staff = await this.staff.forAccount(auth.scope, auth.userId, tx);
    if (!staff) {
      throw new ForbiddenException("An active linked staff profile is required");
    }
    return staff;
  }

  private async owned(auth: ClaimAuthorization, id: string, tx?: TransactionContext) {
    const claim = await this.repo.get(auth.scope, id, tx);
    if (!claim || claim.claimantUserId !== auth.userId) {
      throw new NotFoundException("Expense claim not found");
    }
    const staff = await this.activeStaff(auth, tx);
    if (staff.id !== claim.staffId) {
      throw new ForbiddenException("The staff profile for this claim has changed");
    }
    return claim;
  }

  private async visible(auth: ClaimAuthorization, id: string) {
    const claim = await this.repo.get(auth.scope, id);
    if (!claim || !isVisible(claim, auth)) {
      throw new NotFoundException("Expense claim not found");
    }
    return claim;
  }
}

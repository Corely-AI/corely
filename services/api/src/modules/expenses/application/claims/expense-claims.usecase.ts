import {
  BadRequestException,
  ConflictException,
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
  ExpenseClaimEventTypeSchema,
  ExpenseClaimListQuerySchema,
  ExpenseClaimVersionSchema,
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  UpdateExpenseClaimSchema,
  type ExpenseClaim,
  type ExpenseClaimOptions,
  type ExpenseClaimPage,
  type ExpenseClaimReceipt,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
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
import { ClaimAccessService, type ClaimAuthorization } from "./claim-access.service";
import { ClaimAllocationService } from "./claim-allocation.service";
import { requireClaimIdempotencyKey, toHttpError } from "./claim-errors";
import { ExpenseClaimRepository, type ClaimScope } from "./claim-repository.port";
import { isReviewable, projectClaim, summarizeClaim } from "./claim-views";

const PAGE_SIZE = 25;
const { submit: SUBMIT, review: REVIEW } = EXPENSE_CLAIM_PERMISSIONS;

type ClaimAction =
  | "created"
  | "updated"
  | "receipt-added"
  | "receipt-removed"
  | "submitted"
  | "recalled"
  | "withdrawn";
type Change = (
  claim: ExpenseClaimRecord,
  now: string,
  auth: ClaimAuthorization
) => ExpenseClaimRecord | Promise<ExpenseClaimRecord>;
type Command = {
  action: ClaimAction;
  id: string | null;
  input: object;
  key: string | undefined;
  ctx: UseCaseContext;
};

const receiptOwner = (scope: ClaimScope, claimId: string, receiptId: string) => ({
  ...scope,
  receiptId: `claim-${claimId}-${receiptId}`,
});
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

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
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<ExpenseClaimPage> {
    const { view, status, page } = ExpenseClaimListQuerySchema.parse(query);
    const auth = await this.access.require(ctx, view === "review" ? REVIEW : SUBMIT);
    const { items, total } = await this.repo.list(auth.scope, {
      audience: { kind: view === "review" ? "reviewer" : "claimant", userId: auth.userId },
      status,
      page,
      pageSize: PAGE_SIZE,
    });
    return {
      items: items.map((claim) => summarizeClaim(claim, auth)),
      total,
      page,
      pageSize: PAGE_SIZE,
      access: { canSubmit: auth.can(SUBMIT), canReview: auth.can(REVIEW) },
    };
  }

  /** Choices for the claim form, such as the cost dimensions the employee can pick from. */
  async options(ctx: UseCaseContext): Promise<ExpenseClaimOptions> {
    const { scope } = await this.access.require(ctx, SUBMIT);
    return { allocations: await this.allocations.options(scope.workspaceId) };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<ExpenseClaim> {
    const auth = await this.access.authorize(ctx);
    return projectClaim(await this.visible(auth, id), auth);
  }

  async create(raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { draft } = CreateExpenseClaimSchema.parse(raw);
    const command: Command = { action: "created", id: null, input: { draft }, key, ctx };
    return this.run(command, async (auth, now, tx) => {
      const staff = await this.activeStaff(auth, tx);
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
        createdAt: now,
        updatedAt: now,
      };
    });
  }

  async update(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, draft } = UpdateExpenseClaimSchema.parse(raw);
    const command: Command = { action: "updated", id, input: { version, draft }, key, ctx };
    return this.change(command, version, async (claim, now, auth) => {
      await this.allocations.resolve(auth.scope.workspaceId, draft.allocation, false);
      return updateDraft(claim, draft, now);
    });
  }

  async submit(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = ExpenseClaimVersionSchema.parse(raw);
    const command: Command = { action: "submitted", id, input: { version }, key, ctx };
    return this.change(command, version, async (claim, now, auth) => {
      const labels = await this.allocations.resolve(
        auth.scope.workspaceId,
        claim.draft.allocation,
        true
      );
      return submitClaim(claim, labels, now);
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
      return apply(claim, now, auth);
    });
  }

  /** Authorize, then replay or apply. State, audit, event and replay commit together. */
  private async run(
    { action, id, input, key, ctx }: Command,
    work: (
      auth: ClaimAuthorization,
      now: string,
      tx: TransactionContext
    ) => Promise<ExpenseClaimRecord>
  ): Promise<ExpenseClaim> {
    const idempotencyKey = requireClaimIdempotencyKey(key);
    const { scope } = await this.access.require(ctx, SUBMIT);
    try {
      return await this.repo.transaction(scope, async (tx) => {
        const auth = await this.access.require(ctx, SUBMIT, tx);
        const commandKey = digest([auth.userId, idempotencyKey]);
        const fingerprint = digest([action, id, input]);
        const replay = await this.repo.replay(auth.scope, commandKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException("The idempotency key is already used for another command");
          }
          return projectClaim(replay.record, auth);
        }
        const record = await work(auth, this.clock.now().toISOString(), tx);
        await this.repo.save(auth.scope, record, tx);
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, record }, tx);
        await this.recordChange(action, record, auth, ctx, tx);
        return projectClaim(record, auth);
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private async recordChange(
    action: ClaimAction,
    { id, version, status }: ExpenseClaimRecord,
    auth: ClaimAuthorization,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const { tenantId, workspaceId } = auth.scope;
    await this.audit.log(
      {
        tenantId,
        userId: auth.userId,
        action: `expenses.claim.${action}`,
        entityType: "ExpenseClaim",
        entityId: id,
        metadata: { workspaceId, version, status },
      },
      tx
    );
    // Draft edits have no event type, so they stay private.
    const event = ExpenseClaimEventTypeSchema.safeParse(`expenses.claim.${action}`);
    if (event.success) {
      await this.outbox.enqueue(
        {
          tenantId,
          eventType: event.data,
          payload: { claimId: id, workspaceId, version },
          correlationId: ctx.correlationId,
        },
        tx
      );
    }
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
    const own = claim?.claimantUserId === auth.userId && auth.can(SUBMIT);
    if (!claim || !(own || isReviewable(claim, auth))) {
      throw new NotFoundException("Expense claim not found");
    }
    return claim;
  }
}

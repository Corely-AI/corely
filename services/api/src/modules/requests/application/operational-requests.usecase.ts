import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  OperationalRequestReminderEvent,
  OperationalRequestReminderSchema,
  OperationalRequestRoutingMissingCode,
  SubmitOperationalRequestDraftSchema,
  isShiftRequestKind,
  type AddOperationalRequestAttachment,
  type OperationalRequestDraft,
  type OperationalRequestsPage,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { ApprovalPolicyService } from "../../approvals/public";
import {
  DocumentsApplication,
  OPERATIONAL_REQUEST_DOCUMENT_PREFIX,
  OperationalRequestDocuments,
} from "../../documents/public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { StaffAbsenceUseCase, StaffOperationsLookup } from "../../people/public";
import { PUBLISHED_PROCEDURES, type PublishedProcedureReader } from "../../knowledge/public";
import { TenantEntitlementService } from "../../platform/public";
import { OperationalRequestRepository, type RequestScope } from "./ports/request-repository.port";
import {
  REQUEST_SHIFT_CHANGES,
  type RequestShiftChangesPort,
} from "./ports/request-shift-changes.port";
import { RequestCore } from "./request-core";
import type { OperationalRequestRecord } from "./request-record";
import { RequestReviewFlow } from "./request-review-flow";
import { RequestRoutingFlow } from "./request-routing-flow";
import { RequestCashBookkeeping } from "./request-cash-bookkeeping";
import {
  appendReview,
  beginsWithMediaSignature,
  digest,
  idKeySchema,
  isAssignedReviewer,
  parseCommand,
  queuePage,
  type Command,
  type RequestAuthorization,
} from "./request-support";

const REVIEW_REMINDER_DELAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

@Injectable()
export class OperationalRequestsUseCase {
  private readonly core: RequestCore;
  private readonly review: RequestReviewFlow;
  private readonly routing: RequestRoutingFlow;

  constructor(
    private readonly repo: OperationalRequestRepository,
    permissions: GetWorkspacePermissionsUseCase,
    entitlements: TenantEntitlementService,
    private readonly staff: StaffOperationsLookup,
    approvals: ApprovalPolicyService,
    private readonly attachments: OperationalRequestDocuments,
    documents: DocumentsApplication,
    @Inject(AUDIT_PORT) audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    absences: StaffAbsenceUseCase,
    @Inject(PUBLISHED_PROCEDURES)
    private readonly procedures: Pick<PublishedProcedureReader, "canRead">,
    /** SHIFT-04: Shifts public port; without it shift requests are unavailable. */
    @Optional()
    @Inject(REQUEST_SHIFT_CHANGES)
    private readonly shiftChanges?: RequestShiftChangesPort,
    @Optional() cashBookkeeping?: RequestCashBookkeeping
  ) {
    this.core = new RequestCore({
      repo,
      permissions,
      entitlements,
      approvals,
      documents,
      audit,
      outbox,
      procedures,
      shiftChanges,
      cashBookkeeping,
    });
    this.review = new RequestReviewFlow(this.core, absences);
    this.routing = new RequestRoutingFlow(this.core);
  }

  async list(query: unknown, ctx: UseCaseContext): Promise<OperationalRequestsPage> {
    const auth = await this.core.authorize(ctx);
    const records = await this.repo.list(auth.scope, auth.userId);
    return queuePage(records, query, auth);
  }

  async inbox(query: unknown, ctx: UseCaseContext): Promise<OperationalRequestsPage> {
    const initial = await this.core.authorize(ctx);
    if (!initial.can("requests.review")) {
      throw new ForbiddenException("Request review permission required");
    }
    return this.repo.transaction(initial.scope, async (tx) => {
      const auth = await this.core.authorize(ctx, tx);
      if (!auth.can("requests.review")) {
        throw new ForbiddenException("Request review permission required");
      }
      const records = await this.repo.listAssigned(auth.scope, auth.userId, tx);
      const policies = new Map<string, string | null>();
      const available: OperationalRequestRecord[] = [];
      for (const record of records) {
        if (!record.approval || !isAssignedReviewer(record, auth)) {
          continue;
        }
        const { policyId } = record.approval;
        if (!policies.has(policyId)) {
          policies.set(policyId, await this.core.reviewerForPolicy(auth.scope, policyId, tx));
        }
        if (policies.get(policyId) === auth.userId) {
          available.push(record);
        }
      }
      return {
        ...queuePage(available, query, auth, true),
        sourceUnavailable: records.length !== available.length,
      };
    });
  }

  async detail(id: string, ctx: UseCaseContext) {
    const auth = await this.core.authorize(ctx);
    return this.core.project(await this.core.requireVisibleRecord(auth, id), ctx, auth);
  }

  async requireCashBookkeepingReviewer(ctx: UseCaseContext, tx: TransactionContext) {
    const auth = await this.core.authorize(ctx, tx);
    if (!auth.can("requests.review")) {
      throw new ForbiddenException("Request review permission required");
    }
    return auth;
  }

  async withCashBookkeepingRequest<T>(
    id: string,
    ctx: UseCaseContext,
    tx: TransactionContext,
    work: (
      request: {
        id: string;
        version: number;
        businessDate: string;
        subject: string;
        details: string;
      },
      record: OperationalRequestRecord,
      saveDraft: (draftId: string) => Promise<void>
    ) => Promise<T>
  ): Promise<T> {
    const auth = await this.requireCashBookkeepingReviewer(ctx, tx);
    return this.repo.transaction(
      auth.scope,
      async (transaction) => {
        const current = await this.requireCashBookkeepingReviewer(ctx, transaction);
        const request = await this.core.requireReviewer(current, id, transaction);
        const { draft } = request;
        if (
          request.status !== "SUBMITTED" ||
          draft.kind !== "CASH_BOOKKEEPING" ||
          !draft.businessDate
        ) {
          throw new NotFoundException("Submitted cash-bookkeeping request not found");
        }
        return work(
          {
            id: request.id,
            version: request.version,
            businessDate: draft.businessDate,
            subject: draft.subject,
            details: draft.details,
          },
          request,
          async (id) => {
            if (request.cashDraft?.id !== id) {
              await this.repo.save(
                current.scope,
                { ...request, cashDraft: { id, requestVersion: request.version } },
                transaction
              );
            }
          }
        );
      },
      tx
    );
  }

  async canRead(id: string, ctx: UseCaseContext): Promise<boolean> {
    try {
      const auth = await this.core.authorize(ctx);
      await this.core.requireVisibleRecord(auth, id);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }

  routes(ctx: UseCaseContext) {
    return this.routing.routes(ctx);
  }

  configureRoute(kind: unknown, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.routing.configureRoute(kind, raw, key, ctx);
  }

  decide(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.review.decide(id, raw, key, ctx);
  }

  /** Applies an approved absence (People) or retries a failed shift request (Shifts). */
  applyApprovedAbsence(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.review.apply(id, raw, key, ctx);
  }

  async download(id: string, attachmentId: string, ctx: UseCaseContext) {
    const auth = await this.core.authorize(ctx);
    const request = await this.core.requireVisibleRecord(auth, id);
    if (!request.attachments.some((attachment) => attachment.id === attachmentId)) {
      throw new NotFoundException("Request attachment not found");
    }
    const url = await this.attachments.downloadUrl({ ...auth.scope, id }, attachmentId);
    if (!url) {
      throw new NotFoundException("Request attachment not found");
    }
    return { url };
  }

  async command(
    kind: Command["kind"],
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const initial = await this.core.authorize(ctx);
    const idempotencyKey = idKeySchema.parse(key);
    const parsed = parseCommand(kind, id, body);
    const fingerprint = digest(parsed);
    const commandKey = digest([initial.userId, idempotencyKey]);
    return this.repo.transaction(initial.scope, async (tx) => {
      if (parsed.kind === "create" || parsed.kind === "submit") {
        await this.staff.lock(initial.scope, tx);
      }
      const auth = await this.core.authorize(ctx, tx);
      if (!auth.can("requests.own.submit")) {
        throw new ForbiddenException("Request submission permission required");
      }
      const existing = await this.repo.replay(auth.scope, commandKey, tx);
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          throw new ConflictException("The idempotency key is already used for another command");
        }
        const live = await this.requireOwnedRecord(auth.scope, auth.userId, existing.record.id, tx);
        return this.core.project(
          { ...existing.record, procedureId: live.procedureId },
          ctx,
          auth,
          tx
        );
      }
      const now = new Date().toISOString();
      const previous =
        parsed.kind === "create"
          ? null
          : await this.requireOwnedRecord(auth.scope, auth.userId, parsed.id, tx);
      const next = await this.apply(parsed, previous, auth, ctx, now, tx);
      await this.repo.save(auth.scope, next, tx);
      await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, record: next }, tx);
      await this.core.recordMutation(
        auth.scope,
        auth.userId,
        next,
        parsed.kind,
        ctx.correlationId,
        tx
      );
      if (parsed.kind === "submit") {
        await this.outbox.enqueue(
          {
            eventType: OperationalRequestReminderEvent,
            tenantId: auth.scope.tenantId,
            payload: {
              requestId: next.id,
              workspaceId: auth.scope.workspaceId,
              version: next.version,
            },
            correlationId: ctx.correlationId,
            availableAt: new Date(Date.parse(now) + REVIEW_REMINDER_DELAY_MS),
          },
          tx
        );
      }
      return this.core.project(next, ctx, auth, tx);
    });
  }

  private async apply(
    command: Command,
    previous: OperationalRequestRecord | null,
    auth: RequestAuthorization,
    ctx: UseCaseContext,
    now: string,
    tx: TransactionContext
  ): Promise<OperationalRequestRecord> {
    if (command.kind === "create") {
      const requesterStaffId = await this.activeStaff(auth.scope, auth.userId, tx);
      await this.validateDraft(command.draft, requesterStaffId, auth, ctx, tx);
      return {
        id: randomUUID(),
        requesterUserId: auth.userId,
        requesterStaffId,
        kind: command.draft.kind,
        status: "DRAFT",
        draft: command.draft,
        version: 1,
        createdAt: now,
        updatedAt: now,
        submittedAt: null,
        withdrawnAt: null,
        attachments: [],
        approval: null,
        review: [],
        application: null,
        applicationAbsenceId: null,
        procedureId: null,
      };
    }
    if (!previous) {
      throw new NotFoundException("Request not found");
    }
    const version = command.kind === "attach" ? command.input.version : command.version;
    if (version !== previous.version) {
      throw new ConflictException("The request changed. Reload it before trying again.");
    }
    const next = { ...previous, version: previous.version + 1, updatedAt: now };
    if (command.kind === "withdraw") {
      if (!["DRAFT", "SUBMITTED", "RETURNED"].includes(previous.status)) {
        throw new ConflictException("This request cannot be withdrawn");
      }
      return { ...next, status: "WITHDRAWN", withdrawnAt: now };
    }
    if (previous.status !== "DRAFT" && previous.status !== "RETURNED") {
      throw new ConflictException("Only drafts and returned requests can be changed or submitted");
    }
    if (command.kind === "link-procedure") {
      if (command.procedureId && !(await this.procedures.canRead(command.procedureId, ctx, tx))) {
        throw new NotFoundException("Procedure unavailable");
      }
      return { ...next, procedureId: command.procedureId };
    }
    if (command.kind === "update") {
      if (previous.kind !== command.draft.kind) {
        throw new BadRequestException("A draft's template cannot be changed");
      }
      await this.validateDraft(command.draft, previous.requesterStaffId, auth, ctx, tx);
      return { ...next, draft: command.draft };
    }
    if (command.kind === "attach") {
      return {
        ...next,
        attachments: [
          ...next.attachments,
          await this.addAttachment(auth.scope, next, command.input, tx),
        ],
      };
    }
    const draft = SubmitOperationalRequestDraftSchema.parse(previous.draft);
    const staffId = await this.activeStaff(auth.scope, auth.userId, tx);
    if (staffId !== previous.requesterStaffId) {
      throw new ForbiddenException("The staff profile for this request has changed");
    }
    // Resubmission rechecks the proposal, so a returned claim cannot outlive its roster.
    await this.validateDraft(draft, staffId, auth, ctx, tx);
    const policyId = await this.repo.route(auth.scope, next.kind, tx);
    const reviewerUserId = policyId
      ? await this.core.reviewerForPolicy(auth.scope, policyId, tx)
      : null;
    if (
      !policyId ||
      !reviewerUserId ||
      reviewerUserId === auth.userId ||
      !(await this.core.canReview(auth.scope, reviewerUserId, tx))
    ) {
      throw new ConflictException({
        code: OperationalRequestRoutingMissingCode,
        message: "No eligible reviewer is configured. Your draft is still saved.",
      });
    }
    return {
      ...next,
      draft,
      status: "SUBMITTED",
      submittedAt: now,
      approval: { policyId, reviewerUserId },
      review: appendReview(previous, {
        action: "SUBMIT",
        at: now,
        note: null,
        version: next.version,
      }),
    };
  }

  /** Policy document access for every kind; Shifts rechecks claim and swap proposals. */
  private async validateDraft(
    draft: OperationalRequestDraft,
    requesterStaffId: string,
    auth: RequestAuthorization,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    await this.core.validatePolicy(draft.policyDocumentId, ctx, auth.can("documents.read"));
    if (!isShiftRequestKind(draft.kind)) {
      return;
    }
    if (!this.shiftChanges) {
      throw new BadRequestException("Shift requests are not available");
    }
    await this.shiftChanges.validateProposal(requesterStaffId, draft, ctx, tx);
  }

  private async addAttachment(
    scope: RequestScope,
    record: OperationalRequestRecord,
    input: AddOperationalRequestAttachment,
    tx: TransactionContext
  ) {
    if (record.attachments.length >= MAX_ATTACHMENTS) {
      throw new BadRequestException("A request can have up to five attachments");
    }
    const bytes = Buffer.from(input.base64, "base64");
    if (bytes.length > MAX_ATTACHMENT_BYTES || !beginsWithMediaSignature(bytes, input.mediaType)) {
      throw new BadRequestException("Select a PDF, PNG or JPEG file up to 2 MB");
    }
    const owner = { ...scope, id: record.id };
    const id = `${OPERATIONAL_REQUEST_DOCUMENT_PREFIX}${record.id}-${record.version}`;
    const staged = await this.attachments.stage(owner, {
      filename: input.name,
      contentType: input.mediaType,
      bytes,
    });
    await this.attachments.register(owner, staged, tx, id);
    return { id, name: staged.filename, mediaType: staged.contentType, size: staged.sizeBytes };
  }

  async deliverReminder(
    tenantId: string,
    raw: unknown,
    deliver: (
      input: {
        scope: RequestScope;
        reviewerUserId: string;
        requestId: string;
        version: number;
      },
      tx: TransactionContext
    ) => Promise<void>
  ): Promise<void> {
    const { workspaceId, requestId, version } = OperationalRequestReminderSchema.parse(raw);
    const scope = { tenantId, workspaceId };
    await this.repo.transaction(scope, async (tx) => {
      const record = await this.repo.get(scope, requestId, tx);
      if (!record?.approval || record.status !== "SUBMITTED" || record.version !== version) {
        return;
      }
      const reviewerUserId = record.approval.reviewerUserId;
      let auth: RequestAuthorization;
      try {
        auth = await this.core.authorize({ ...scope, userId: reviewerUserId }, tx);
      } catch (error) {
        if (error instanceof ForbiddenException || error instanceof NotFoundException) {
          return;
        }
        throw error;
      }
      if (
        !isAssignedReviewer(record, auth) ||
        (await this.core.reviewerForPolicy(scope, record.approval.policyId, tx)) !== reviewerUserId
      ) {
        return;
      }
      await deliver({ scope, reviewerUserId, requestId, version }, tx);
    });
  }

  private async activeStaff(scope: RequestScope, userId: string, tx: TransactionContext) {
    const staff = await this.staff.forAccount(scope, userId, tx);
    if (!staff) {
      throw new ForbiddenException("An active linked staff profile is required");
    }
    return staff.id;
  }

  private async requireOwnedRecord(
    scope: RequestScope,
    userId: string,
    id: string,
    tx?: TransactionContext
  ) {
    const record = await this.repo.get(scope, id, tx);
    if (!record || record.requesterUserId !== userId) {
      throw new NotFoundException("Request not found");
    }
    return record;
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import {
  ApprovalPolicyStepSchema,
  isShiftRequestKind,
  type OperationalRequest,
} from "@corely/contracts";
import {
  isOk,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import type { ApprovalPolicyService } from "../../approvals/public";
import type { DocumentsApplication } from "../../documents/public";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { PublishedProcedureReader } from "../../knowledge/public";
import type { TenantEntitlementService } from "../../platform/public";
import type { OperationalRequestRepository, RequestScope } from "./ports/request-repository.port";
import type { RequestShiftChangesPort } from "./ports/request-shift-changes.port";
import type { OperationalRequestRecord } from "./request-record";
import type { RequestCashBookkeeping } from "./request-cash-bookkeeping";
import {
  canApplyRecord,
  grants,
  isAssignedReviewer,
  type MutationKind,
  type RequestAuthorization,
} from "./request-support";

const approvalSpec = z.object({
  meta: z.object({ policy: z.object({ steps: z.tuple([ApprovalPolicyStepSchema]) }) }),
});
const eventKinds = new Set<MutationKind>([
  "submit",
  "withdraw",
  "decide",
  "apply",
  "apply-failed",
  "link-procedure",
]);

export interface RequestCoreDeps {
  repo: OperationalRequestRepository;
  permissions: GetWorkspacePermissionsUseCase;
  entitlements: TenantEntitlementService;
  approvals: ApprovalPolicyService;
  documents: DocumentsApplication;
  audit: AuditPort;
  outbox: OutboxPort;
  procedures: Pick<PublishedProcedureReader, "canRead">;
  shiftChanges: RequestShiftChangesPort | undefined;
  cashBookkeeping?: RequestCashBookkeeping;
}

/**
 * Authorization, reviewer resolution, mutation recording and projection shared by the request,
 * review and routing flows of `OperationalRequestsUseCase`. Not a Nest provider.
 */
export class RequestCore {
  constructor(readonly deps: RequestCoreDeps) {}

  get repo() {
    return this.deps.repo;
  }

  async authorize(ctx: UseCaseContext, tx?: TransactionContext): Promise<RequestAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.deps.permissions.execute(ctx, tx);
    const can = (key: string) => grants(permissions, key);
    const entitlement = await this.deps.entitlements.getTenantEntitlement(tenantId, tx);
    if (
      !can("requests.read") ||
      !entitlement.isAppEnabled("requests") ||
      !entitlement.isAppEnabled("people")
    ) {
      throw new ForbiddenException("Requests access denied");
    }
    return { scope: { tenantId, workspaceId }, userId, can };
  }

  async reviewerForPolicy(scope: RequestScope, policyId: string, tx?: TransactionContext) {
    const definition = await this.deps.approvals.findActiveOperationalReviewPolicy(
      scope.tenantId,
      policyId,
      tx
    );
    if (!definition) {
      return null;
    }
    try {
      const spec = approvalSpec.parse(JSON.parse(definition.spec));
      return spec.meta.policy.steps[0].assigneeUserId ?? null;
    } catch {
      return null;
    }
  }

  async canReview(scope: RequestScope, userId: string, tx: TransactionContext) {
    try {
      const { permissions } = await this.deps.permissions.execute({ ...scope, userId }, tx);
      return grants(permissions, "requests.read") && grants(permissions, "requests.review");
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async requireVisibleRecord(auth: RequestAuthorization, id: string, tx?: TransactionContext) {
    const record = await this.repo.get(auth.scope, id, tx);
    if (
      !record ||
      (record.requesterUserId !== auth.userId &&
        (record.status === "RETURNED" ||
          !record.approval ||
          !isAssignedReviewer(record, auth) ||
          (await this.reviewerForPolicy(auth.scope, record.approval.policyId, tx)) !== auth.userId))
    ) {
      throw new NotFoundException("Request not found");
    }
    return record;
  }

  async requireReviewer(auth: RequestAuthorization, id: string, tx: TransactionContext) {
    const record = await this.repo.get(auth.scope, id, tx);
    if (!record || (record.requesterUserId !== auth.userId && !isAssignedReviewer(record, auth))) {
      throw new NotFoundException("Request not found");
    }
    if (
      !isAssignedReviewer(record, auth) ||
      !record.approval ||
      (await this.reviewerForPolicy(auth.scope, record.approval.policyId, tx)) !== auth.userId
    ) {
      throw new ForbiddenException("Only the assigned reviewer can act on this request");
    }
    return record;
  }

  async reviewReplay(
    auth: RequestAuthorization,
    key: string,
    fingerprint: string,
    tx: TransactionContext
  ) {
    const existing = await this.repo.replay(auth.scope, key, tx);
    if (existing && existing.fingerprint !== fingerprint) {
      throw new ConflictException("The idempotency key is already used for another command");
    }
    return existing?.record;
  }

  async saveReviewMutation(
    auth: RequestAuthorization,
    record: OperationalRequestRecord,
    kinds: readonly MutationKind[],
    key: string,
    fingerprint: string,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    await this.repo.save(auth.scope, record, tx);
    await this.repo.saveReplay(auth.scope, key, { fingerprint, record }, tx);
    for (const kind of kinds) {
      await this.recordMutation(auth.scope, auth.userId, record, kind, ctx.correlationId, tx);
    }
    return this.project(record, ctx, auth, tx);
  }

  async recordMutation(
    scope: RequestScope,
    userId: string,
    request: OperationalRequestRecord,
    kind: MutationKind,
    correlationId: string | undefined,
    tx: TransactionContext
  ) {
    const action = `requests.operational.${kind}`;
    const { id, version, status } = request;
    await this.deps.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action,
        entityType: "OperationalRequest",
        entityId: id,
        metadata: { workspaceId: scope.workspaceId, version, status },
      },
      tx
    );
    if (eventKinds.has(kind)) {
      await this.deps.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: action,
          payload: { requestId: id, workspaceId: scope.workspaceId, version },
          correlationId,
        },
        tx
      );
    }
  }

  async validatePolicy(id: string | null, ctx: UseCaseContext, permitted: boolean) {
    if (id && !(await this.canReadPolicy(id, ctx, permitted))) {
      throw new BadRequestException("The policy document is unavailable");
    }
  }

  async canReadPolicy(id: string | null, ctx: UseCaseContext, permitted: boolean) {
    if (!id || !permitted) {
      return false;
    }
    const result = await this.deps.documents.getDocument.execute({ documentId: id }, ctx);
    return isOk(result) && result.value.document.status === "READY";
  }

  async project(
    record: OperationalRequestRecord,
    ctx: UseCaseContext,
    auth: RequestAuthorization,
    tx?: TransactionContext
  ): Promise<OperationalRequest> {
    const { id, kind, status, draft, version, createdAt, updatedAt } = record;
    const { submittedAt, withdrawnAt, attachments, procedureId } = record;
    const canReadPolicy = await this.canReadPolicy(
      draft.policyDocumentId,
      ctx,
      auth.can("documents.read")
    );
    const ownerCanWrite = record.requesterUserId === auth.userId && auth.can("requests.own.submit");
    const reviewer = isAssignedReviewer(record, auth);
    const procedure = procedureId
      ? (await this.deps.procedures.canRead(procedureId, ctx, tx))
        ? { state: "available" as const, id: procedureId }
        : { state: "unavailable" as const }
      : null;
    const shifts = this.deps.shiftChanges;
    const shiftChange = !isShiftRequestKind(kind)
      ? null
      : shifts
        ? await shifts.describe(auth.scope, record.requesterStaffId, draft, tx)
        : { state: "unavailable" as const };
    return {
      id,
      kind,
      status,
      version,
      createdAt,
      updatedAt,
      submittedAt,
      withdrawnAt,
      attachments,
      draft: { ...draft, policyDocumentId: canReadPolicy ? draft.policyDocumentId : null },
      canReadPolicy,
      review: record.review,
      application: record.application,
      actions: {
        canEdit: ownerCanWrite && ["DRAFT", "RETURNED"].includes(status),
        canWithdraw: ownerCanWrite && ["DRAFT", "SUBMITTED", "RETURNED"].includes(status),
        canDecide: reviewer && status === "SUBMITTED",
        canApply: reviewer && canApplyRecord(record),
      },
      procedure,
      ...(reviewer &&
        kind === "CASH_BOOKKEEPING" &&
        this.deps.cashBookkeeping && {
          cashBookkeeping: await this.deps.cashBookkeeping.review(auth.scope, record, tx),
        }),
      shiftChange:
        record.application?.status === "APPLIED" && shiftChange?.state === "available"
          ? { ...shiftChange, currentVersion: null }
          : shiftChange,
    };
  }
}

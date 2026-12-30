import type { SupplierTopUps } from "./supplier-top-ups";
import { createHash, randomUUID } from "node:crypto";
import { publishFinanceRuleOwnerEvent } from "../../../shared/finance-inbox/finance-rule-owner";
import {
  ApprovalPolicyStepSchema,
  ApprovalRulesSchema,
  VendorBillReviewSchema,
  type ExternalBillSchedule,
  type ExternalBillScheduleCommand,
  type ClearSpendHold,
  type VendorBillReview,
  type VendorBillReviewCommand,
  type VendorBillReviewEntry,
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
import { z } from "zod";
import type { ApprovalPolicyService } from "../../approvals/public";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { IdempotencyStoragePort } from "../../../shared/ports/idempotency-storage.port";
import type { SpendSafetyService } from "../../spend-safety/public";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import type { WorkspaceScope } from "./invoice-email-intake";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import type {
  BillReviewRecord,
  VendorBillReviewStore,
} from "./ports/vendor-bill-review-store.port";
import type { SupplierQueryPort } from "./ports/supplier-query.port";

const policySpec = z.object({
  meta: z.object({
    policy: z.object({
      steps: z.tuple([ApprovalPolicyStepSchema]),
      rules: ApprovalRulesSchema.optional(),
    }),
  }),
});
const replaySchema = z.object({ fingerprint: z.string(), result: VendorBillReviewSchema });
const reviewable = ["APPROVED", "POSTED", "PARTIALLY_PAID"] as const;
type Actor = WorkspaceScope & { userId: string; canManage?: boolean };

export class VendorBillReviewService {
  constructor(
    private readonly deps: {
      bills: VendorBillRepositoryPort;
      suppliers: Pick<SupplierQueryPort, "getSupplierById">;
      store: VendorBillReviewStore;
      policies: Pick<ApprovalPolicyService, "getPolicy">;
      permissions: Pick<GetWorkspacePermissionsUseCase, "execute">;
      idempotency: IdempotencyStoragePort;
      unitOfWork: UnitOfWorkPort;
      audit: AuditPort;
      outbox: OutboxPort;
      clock: ClockPort;
      assertRoutingResolved?: (
        scope: WorkspaceScope,
        id: string,
        tx?: TransactionContext
      ) => Promise<void>;
      safety?: SpendSafetyService;
      topUps: Pick<SupplierTopUps, "assertForApproval" | "reserveApprovedBillNumber">;
    }
  ) {}

  async getRoute(scope: WorkspaceScope) {
    return { policyId: await this.deps.store.route(scope) };
  }

  async configure(scope: Actor, policyId: string | null) {
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      if (policyId) {
        const reviewer = await this.reviewer(scope, policyId, tx);
        if (!(await this.canWrite({ ...scope, userId: reviewer }, tx))) {
          throw new ValidationError(
            "The selected reviewer needs Purchasing access in this workspace"
          );
        }
      }
      await this.deps.store.setRoute(scope, policyId, tx);
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.bill.review-route-set",
          entityType: "Workspace",
          entityId: scope.workspaceId,
          metadata: { policyId },
        },
        tx
      );
    });
    return { policyId };
  }

  async assertDirectApprovalAllowed(bill: VendorBillAggregate, tx?: TransactionContext) {
    if (!bill.workspaceId) {
      return;
    }
    const scope = { tenantId: bill.tenantId, workspaceId: bill.workspaceId };
    await this.deps.assertRoutingResolved?.(scope, bill.id, tx);
    await this.deps.topUps.assertForApproval(bill, tx);
    const [policyId, record] = await Promise.all([
      this.deps.store.route(scope, tx),
      this.deps.store.get(scope, bill.id, tx),
    ]);
    if (policyId || record.history.at(-1)?.action === "SUBMIT") {
      throw new ConflictError("This bill must be approved through the workspace review flow");
    }
    if (this.deps.safety) {
      if (!tx) {
        throw new ConflictError("Bill approval requires a spend-safety transaction");
      }
      await this.deps.safety.assertClear({ kind: "BILL", id: bill.id }, scope, tx);
    }
  }

  async safety(scope: Actor, id: string) {
    const bill = await this.deps.bills.findById(scope.tenantId, id, scope.workspaceId);
    if (!bill || !this.deps.safety) {
      throw new NotFoundError("Vendor bill not found");
    }
    if (!bill.workspaceId) {
      return null;
    }
    const [review, record, policy, canWrite] = await Promise.all([
      this.deps.safety.inspect({ kind: "BILL", id }, scope),
      this.deps.store.get(scope, id),
      this.deps.store.route(scope),
      this.canWrite(scope),
    ]);
    const permitted = await this.canClear(scope, bill, record, policy, canWrite);
    return {
      ...review,
      canClear: review.canClear && permitted,
      clearance: canWrite ? review.clearance : null,
    };
  }

  async clearSafety(scope: Actor, id: string, input: ClearSpendHold) {
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      const bill = await this.deps.bills.findByIdForUpdate(
        scope.tenantId,
        id,
        scope.workspaceId,
        tx
      );
      if (!bill || bill.workspaceId !== scope.workspaceId || !this.deps.safety) {
        throw new NotFoundError("Vendor bill not found");
      }
      const [record, policy, canWrite] = await Promise.all([
        this.deps.store.get(scope, id, tx),
        this.deps.store.route(scope, tx),
        this.canWrite(scope, tx),
      ]);
      if (!(await this.canClear(scope, bill, record, policy, canWrite, tx))) {
        throw new ForbiddenError("Only an authorized bill reviewer can clear a hold.");
      }
      return this.deps.safety.clear({ kind: "BILL", id }, scope, input, tx);
    });
  }

  private async canClear(
    scope: Actor,
    bill: VendorBillAggregate,
    record: BillReviewRecord,
    policy: string | null,
    canWrite: boolean,
    tx?: TransactionContext
  ) {
    if (!canWrite || bill.status === "VOID" || bill.status === "PAID") {
      return false;
    }
    const latest = record.history.at(-1);
    if (!latest) {
      return !policy || (bill.status !== "DRAFT" && this.isCurrentReviewer(scope, policy, tx));
    }
    const assignment =
      policy || latest.action === "SUBMIT" || latest.action === "APPROVE"
        ? latest
        : [...record.history].reverse().find(({ action }) => action === "SUBMIT");
    return (
      (assignment?.action === "SUBMIT" || assignment?.action === "APPROVE") &&
      assignment.reviewerUserId === scope.userId &&
      (assignment.action === "APPROVE" || assignment.userId !== scope.userId) &&
      (await this.isCurrentReviewer(scope, assignment.policyId, tx))
    );
  }

  async canReceiveReviewReminder(scope: Actor, id: string, tx?: TransactionContext) {
    const review = await this.view(scope, id, tx);
    const submission = review.history.at(-1);
    return (
      review.actions.includes("APPROVE") &&
      submission?.action === "SUBMIT" &&
      submission.userId !== scope.userId &&
      (await this.isCurrentReviewer(scope, submission.policyId, tx))
    );
  }

  private async isCurrentReviewer(scope: Actor, policyId: string, tx?: TransactionContext) {
    try {
      return (await this.reviewer(scope, policyId, tx)) === scope.userId;
    } catch (error) {
      if (error instanceof ValidationError) {
        return false;
      }
      throw error;
    }
  }

  async reserveApprovedBillNumber(bill: VendorBillAggregate, tx?: TransactionContext) {
    await this.deps.topUps.reserveApprovedBillNumber(bill, tx);
  }

  async view(scope: Actor, id: string, tx?: TransactionContext) {
    const bill = await this.deps.bills.findById(scope.tenantId, id, scope.workspaceId, tx);
    if (!bill) {
      throw new NotFoundError("Vendor bill not found");
    }
    const [record, policyId, canWrite] = await Promise.all([
      bill.workspaceId ? this.deps.store.get(scope, id, tx) : { history: [], schedule: null },
      bill.workspaceId ? this.deps.store.route(scope, tx) : null,
      this.canWrite(scope, tx),
    ]);
    return this.present(scope, bill, record, policyId, canWrite);
  }

  decide(scope: Actor, id: string, input: VendorBillReviewCommand, key: string) {
    return this.command(
      scope,
      id,
      input,
      input.billRevision,
      key,
      async (bill, record, policyId, tx) => {
        await this.deps.assertRoutingResolved?.(scope, bill.id, tx);
        const current = record.history.at(-1);
        const pending = current?.action === "SUBMIT" ? current : null;
        if (bill.status !== "DRAFT") {
          throw new ConflictError("Review requires a draft bill");
        }
        const eventId = randomUUID();
        let reviewer: string;
        let submissionId: string;
        let appliedPolicy: string;
        let managerWithdrawal = false;
        if (input.action === "SUBMIT") {
          await this.deps.topUps.assertForApproval(bill, tx);
          if (!policyId || pending) {
            throw new ConflictError(
              "Choose a review route and withdraw any pending submission first"
            );
          }
          reviewer = await this.reviewer(scope, policyId, tx);
          if (
            reviewer === scope.userId ||
            !(await this.canWrite({ ...scope, userId: reviewer }, tx))
          ) {
            throw new ForbiddenError(
              "A different active Purchasing reviewer must decide this bill"
            );
          }
          await this.validateApproval(bill, tx);
          appliedPolicy = policyId;
          submissionId = eventId;
        } else {
          if (!pending || input.submissionId !== pending.submissionId) {
            throw new ConflictError("The bill submission changed. Refresh it before deciding.");
          }
          reviewer = pending.reviewerUserId;
          appliedPolicy = pending.policyId;
          submissionId = pending.submissionId;
          if (input.action === "WITHDRAW") {
            if (scope.userId !== pending.userId && scope.userId !== reviewer) {
              if (!scope.canManage) {
                throw new ForbiddenError(
                  "Only the submitter, reviewer or a workspace manager can withdraw a bill review"
                );
              }
              if (!input.reason) {
                throw new ValidationError(
                  "Enter a reason for withdrawing on behalf of the submitter"
                );
              }
              managerWithdrawal = true;
            }
          } else {
            if (
              scope.userId !== reviewer ||
              (await this.reviewer(scope, pending.policyId, tx)) !== reviewer
            ) {
              throw new ForbiddenError("Only the assigned reviewer can decide this bill");
            }
            if (pending.billRevision !== input.billRevision) {
              throw new ConflictError(
                "The draft changed after submission. Withdraw and submit the current draft."
              );
            }
          }
          if ((input.action === "RETURN" || input.action === "REJECT") && !input.reason) {
            throw new ValidationError("Enter a reason for the review decision");
          }
          if (input.action === "APPROVE") {
            await this.deps.topUps.assertForApproval(bill, tx);
            await this.validateApproval(bill, tx);
            await this.deps.safety?.assertClear({ kind: "BILL", id }, scope, tx);
            const now = this.deps.clock.now();
            bill.approve(now, now);
            await this.reserveApprovedBillNumber(bill, tx);
            await this.deps.bills.save(scope.tenantId, bill, tx);
            await publishFinanceRuleOwnerEvent(
              this.deps.outbox,
              scope.tenantId,
              {
                workspaceId: scope.workspaceId,
                actorUserId: scope.userId,
                source: { kind: "BILL", id },
                revision: bill.updatedAt.toISOString(),
                occurredAt: now.toISOString(),
                event: "APPROVED",
              },
              tx
            );
          }
        }
        const entry: VendorBillReviewEntry = {
          id: eventId,
          submissionId,
          policyId: appliedPolicy,
          reviewerUserId: reviewer,
          userId: scope.userId,
          billRevision: input.billRevision,
          action: input.action,
          at: this.deps.clock.now().toISOString(),
          ...(input.reason ? { reason: input.reason } : {}),
        };
        record.history.push(entry);
        await this.audit(
          scope,
          id,
          `review-${input.action.toLowerCase()}`,
          {
            workspaceId: scope.workspaceId,
            submissionId,
            revision: input.billRevision,
          },
          tx,
          managerWithdrawal ? { withdrawnByManager: "true", reason: input.reason ?? "" } : undefined
        );
      }
    );
  }

  schedule(
    scope: Actor,
    id: string,
    input: ExternalBillScheduleCommand,
    key: string,
    tx?: TransactionContext
  ) {
    return this.command(
      scope,
      id,
      input,
      input.billRevision,
      key,
      async (bill, record, _policy, tx) => {
        if (!maySchedule(bill)) {
          throw new ConflictError(
            "Only approved bills with an outstanding balance can be scheduled"
          );
        }
        await this.deps.safety?.assertClear({ kind: "BILL", id }, scope, tx);
        const previous = record.schedule;
        const currentRevision = previous ? scheduleRevision(previous) : null;
        if ((input.expectedScheduleRevision ?? null) !== currentRevision) {
          throw new ConflictError("The scheduled payment changed. Reopen the form to update it.");
        }
        if (
          previous?.scheduledDate === input.scheduledDate &&
          previous.evidenceRef === input.evidenceRef
        ) {
          return;
        }
        const revision = randomUUID();
        record.schedule = {
          scheduledDate: input.scheduledDate,
          evidenceRef: input.evidenceRef,
          revision,
        };
        await this.audit(
          scope,
          id,
          "scheduled-externally",
          { workspaceId: scope.workspaceId, scheduledDate: input.scheduledDate },
          tx,
          {
            previousScheduledDate: previous?.scheduledDate ?? "",
            previousEvidenceRef: previous?.evidenceRef ?? "",
            evidenceRef: input.evidenceRef,
            scheduleRevision: revision,
          }
        );
      },
      tx
    );
  }

  private command(
    scope: Actor,
    id: string,
    input: unknown,
    expectedRevision: string,
    key: string,
    change: (
      bill: VendorBillAggregate,
      record: BillReviewRecord,
      policyId: string | null,
      tx: TransactionContext
    ) => Promise<void>,
    transaction?: TransactionContext
  ) {
    const execute = async (tx: TransactionContext) => {
      if (!(await this.canWrite(scope, tx))) {
        throw new ForbiddenError("Purchasing write access is required");
      }
      const bill = await this.deps.bills.findByIdForUpdate(
        scope.tenantId,
        id,
        scope.workspaceId,
        tx
      );
      if (!bill || bill.workspaceId !== scope.workspaceId) {
        throw new NotFoundError("Workspace vendor bill not found");
      }
      const actionKey = `purchasing.bill-review:${scope.workspaceId}:${id}:${scope.userId}`;
      const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const replay = await this.deps.idempotency.get(actionKey, scope.tenantId, key, tx);
      if (replay) {
        const stored = replaySchema.parse(replay.body);
        if (stored.fingerprint !== fingerprint) {
          throw new ConflictError("The command key was already used for a different action");
        }
        return stored.result;
      }
      if (bill.updatedAt.toISOString() !== expectedRevision) {
        throw new ConflictError("The bill changed. Refresh it before continuing.");
      }
      const [record, policyId] = await Promise.all([
        this.deps.store.get(scope, id, tx),
        this.deps.store.route(scope, tx),
      ]);
      await change(bill, record, policyId, tx);
      await this.deps.store.save(scope, id, record, tx);
      const result = this.present(scope, bill, record, policyId, true);
      await this.deps.idempotency.store(
        actionKey,
        scope.tenantId,
        key,
        { body: { fingerprint, result } },
        tx
      );
      return result;
    };
    return transaction ? execute(transaction) : this.deps.unitOfWork.withinTransaction(execute);
  }

  private async reviewer(scope: Actor, policyId: string, tx?: TransactionContext) {
    try {
      const definition = await this.deps.policies.getPolicy(scope.tenantId, policyId, tx);
      const {
        steps: [step],
        rules,
      } = policySpec.parse(JSON.parse(definition.spec)).meta.policy;
      if (
        definition.type === "APPROVAL" &&
        definition.status === "ACTIVE" &&
        !rules?.all?.length &&
        !rules?.any?.length &&
        step.assigneeUserId &&
        !step.assigneeRoleId &&
        !step.assigneePermissionKey
      ) {
        return step.assigneeUserId;
      }
    } catch (error) {
      if (
        !(
          error instanceof z.ZodError ||
          error instanceof SyntaxError ||
          (error instanceof Error && error.name === "NotFoundException")
        )
      ) {
        throw error;
      }
    }
    throw new ValidationError(
      "Choose an active approval policy with one named reviewer and no routing conditions"
    );
  }

  private async canWrite(scope: Actor, tx?: TransactionContext) {
    const { permissions } = await this.deps.permissions.execute(scope, tx);
    return ["purchasing.read", "purchasing.write"].every(
      (key) =>
        !permissions.denied?.includes(key) &&
        (permissions.allowAll || permissions.allowed?.includes(key))
    );
  }

  private async validateApproval(bill: VendorBillAggregate, tx: TransactionContext) {
    if (
      !bill.supplierPartyId ||
      !(await this.deps.suppliers.getSupplierById(bill.tenantId, bill.supplierPartyId, tx))
    ) {
      throw new ValidationError("The bill needs a valid supplier");
    }
    try {
      bill.assertApprovable();
    } catch (error) {
      throw new ValidationError(
        error instanceof Error ? error.message : "The bill cannot be approved"
      );
    }
  }

  async financeRuleReviewer(scope: Actor, id: string, revision: string, tx: TransactionContext) {
    const pending = (await this.deps.store.get(scope, id, tx)).history.at(-1);
    if (pending?.action !== "SUBMIT" || pending.billRevision !== revision) return null;
    return (await this.reviewer(scope, pending.policyId, tx)) === pending.reviewerUserId
      ? pending.reviewerUserId
      : null;
  }

  private async audit(
    scope: Actor,
    id: string,
    kind: string,
    metadata: Record<string, string>,
    tx: TransactionContext,
    auditDetails?: Record<string, string>
  ) {
    await this.deps.audit.log(
      {
        tenantId: scope.tenantId,
        userId: scope.userId,
        action: `purchasing.bill.${kind}`,
        entityType: "VendorBill",
        entityId: id,
        metadata: { ...metadata, ...auditDetails },
      },
      tx
    );
    await this.deps.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: `purchasing.bill.${kind}`,
        payload: { vendorBillId: id, ...metadata },
        dispatch: "outbox-only",
      },
      tx
    );
  }

  private present(
    scope: Actor,
    bill: VendorBillAggregate,
    record: BillReviewRecord,
    policyId: string | null,
    canWrite: boolean
  ): VendorBillReview {
    const actions: VendorBillReview["actions"] = [];
    const latest = record.history.at(-1);
    const billRevision = bill.updatedAt.toISOString();
    let managerWithdrawal = false;
    if (canWrite && bill.status === "DRAFT" && bill.workspaceId === scope.workspaceId) {
      if (latest?.action === "SUBMIT") {
        if (latest.reviewerUserId === scope.userId && latest.billRevision === billRevision) {
          actions.push("APPROVE", "RETURN", "REJECT");
        }
        if (latest.userId === scope.userId || latest.reviewerUserId === scope.userId) {
          actions.push("WITHDRAW");
        } else if (scope.canManage) {
          actions.push("WITHDRAW");
          managerWithdrawal = true;
        }
      } else if (policyId) {
        actions.push("SUBMIT");
      }
    }
    return {
      billRevision,
      routePolicyId: policyId,
      actions,
      history: record.history,
      managerWithdrawal,
      externalSchedule: record.schedule
        ? { ...record.schedule, revision: scheduleRevision(record.schedule) }
        : null,
      mayRecordSchedule: canWrite && bill.workspaceId === scope.workspaceId && maySchedule(bill),
      settlement:
        bill.status === "VOID"
          ? "VOID"
          : bill.status === "DRAFT"
            ? "UNAPPROVED"
            : bill.totals.dueCents <= 0
              ? "SETTLED"
              : bill.totals.paidCents > 0
                ? "PARTIAL"
                : record.schedule
                  ? "SCHEDULED_EXTERNALLY"
                  : "OUTSTANDING",
      accounted: Boolean(bill.postedJournalEntryId) && bill.status !== "VOID",
    };
  }
}

function scheduleRevision(schedule: ExternalBillSchedule) {
  return (
    schedule.revision ??
    createHash("sha256")
      .update(JSON.stringify([schedule.scheduledDate, schedule.evidenceRef]))
      .digest("hex")
  );
}

function maySchedule(bill: VendorBillAggregate) {
  return reviewable.some((status) => status === bill.status) && bill.totals.dueCents > 0;
}

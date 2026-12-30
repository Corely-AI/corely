import {
  NOTIFICATION_EVENTS,
  type FinanceRuleOutcome,
  type FinanceRuleOwnerEvent,
  type NotificationIntentPayload,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../shared/permissions/effective-permissions";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PaymentBatchService } from "../../payment-batches/public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { evaluateFinanceWorkspaceRules } from "../domain/finance-workspace-rules";
import { FinanceWorkspaceRuleStore, type FinanceRuleScope } from "./finance-workspace-rule-store";
import { ManageFinanceWorkspaceRules } from "./manage-finance-workspace-rules";

const actionId = (input: FinanceRuleOwnerEvent) =>
  createHash("sha256")
    .update(JSON.stringify([input.source.kind, input.source.id, input.revision, input.event]))
    .digest("hex");

const notificationCopy = {
  REMIND_REVIEWER: "A finance review is overdue",
  SETTLEMENT_FOLLOW_UP: "A finance settlement was recorded",
  CREDIT_FOLLOW_UP: "A supplier credit was recorded",
} as const;

@Injectable()
export class ExecuteFinanceWorkspaceRule {
  constructor(
    private readonly store: FinanceWorkspaceRuleStore,
    private readonly manage: ManageFinanceWorkspaceRules,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly bills: VendorBillPaymentSource,
    private readonly claims: ClaimPaymentSource,
    private readonly batches: PaymentBatchService,
    @Inject(UNIT_OF_WORK) private readonly work: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(ctx: UseCaseContext) {
    return { items: await this.store.outcomes(await this.manage.authorize(ctx)) };
  }

  handle(tenantId: string, input: FinanceRuleOwnerEvent) {
    return this.work.withinTransaction((tx) =>
      this.execute({ tenantId, workspaceId: input.workspaceId }, input, tx)
    );
  }

  async retry(id: string, ctx: UseCaseContext) {
    const actor = await this.manage.authorize(ctx);
    return this.work.withinTransaction(async (tx) => {
      await this.store.lock(actor, tx);
      const previous = await this.store.receipt(actor, id, tx);
      if (!previous) throw new NotFoundError("Finance rule action not found");
      if (previous.outcome.status !== "FAILED") return previous.outcome;
      return this.execute(actor, previous.input, tx, actor.userId);
    });
  }

  private async execute(
    scope: FinanceRuleScope,
    input: FinanceRuleOwnerEvent,
    tx: TransactionContext,
    retryUserId?: string
  ) {
    await this.store.lock(scope, tx);
    const id = actionId(input);
    const previous = await this.store.receipt(scope, id, tx);
    if (previous && (!retryUserId || previous.outcome.status !== "FAILED")) return previous.outcome;

    const policy = await this.store.read(scope, tx);
    if (!previous && (!policy.enabled || !policy.updatedAt || policy.updatedAt > input.occurredAt))
      return null;

    const actor = { ...scope, userId: retryUserId ?? input.actorUserId };
    const outcome: FinanceRuleOutcome = {
      id,
      rule: null,
      policyVersion: policy.version,
      source: input.source,
      event: input.event,
      action: "MANUAL",
      status: "SKIPPED",
      reason: null,
      batchId: null,
      attempts: (previous?.outcome.attempts ?? 0) + 1,
      updatedAt: this.clock.now().toISOString(),
    };

    if (!policy.enabled || (previous && previous.outcome.policyVersion !== policy.version)) {
      outcome.reason = "POLICY_CHANGED";
    } else if (!(await this.canUseOwner(actor, input, tx))) {
      outcome.status = "FAILED";
      outcome.reason = "ACCESS_CHANGED";
    } else {
      const owner = input.source.kind === "BILL" ? this.bills : this.claims;
      await owner.lock(actor, [input.source.id], tx);
      const current = await owner.financeRuleFacts(actor, input.source.id, tx);
      if (!current || current.revision !== input.revision) {
        outcome.reason = "SOURCE_CHANGED";
      } else {
        const match = evaluateFinanceWorkspaceRules(policy, current.sample);
        if (match.decision !== "MATCHED") {
          outcome.reason = match.reason === "NO_MATCH" ? "NO_MATCH" : "MANUAL_REVIEW";
        } else {
          outcome.rule = match.matches[0];
          if (input.event === "APPROVED" && match.onApproval !== "MANUAL") {
            outcome.action = match.onApproval;
            if (!(await owner.canAccess(actor, tx))) {
              outcome.status = "FAILED";
              outcome.reason = "ACCESS_CHANGED";
            } else {
              const eligible = await this.batches.requireRuleSelection(input.source, actor, tx);
              if (eligible.state === "READY" && eligible.revision) {
                if (match.onApproval === "PREPARE_DRAFT") {
                  const batch = await this.batches.create(
                    [{ source: input.source, revision: eligible.revision }],
                    id,
                    { ...actor, transaction: tx }
                  );
                  outcome.batchId = batch.manifest.id;
                }
                outcome.status = "SUCCEEDED";
              } else {
                outcome.status = "FAILED";
                outcome.reason = eligible.state === "HELD" ? "HELD" : "UNAVAILABLE";
              }
            }
          } else {
            const followUp =
              input.event === "REVIEW_OVERDUE" &&
              current.hasPendingReview &&
              current.reviewerUserId &&
              match.followUps.includes("OVERDUE_REVIEW")
                ? { action: "REMIND_REVIEWER" as const, recipient: current.reviewerUserId }
                : input.event === "SETTLEMENT_RECORDED" &&
                    current.settled &&
                    match.followUps.includes("SETTLEMENT")
                  ? { action: "SETTLEMENT_FOLLOW_UP" as const, recipient: input.actorUserId }
                  : input.event === "CREDIT_RECORDED" && match.followUps.includes("SUPPLIER_CREDIT")
                    ? { action: "CREDIT_FOLLOW_UP" as const, recipient: input.actorUserId }
                    : null;
            if (followUp) {
              outcome.action = followUp.action;
              if (await this.canUseOwner({ ...actor, userId: followUp.recipient }, input, tx)) {
                await this.notify(scope, outcome, followUp.action, followUp.recipient, tx);
                outcome.status = "SUCCEEDED";
              } else {
                outcome.status = "FAILED";
                outcome.reason = "ACCESS_CHANGED";
              }
            } else {
              outcome.reason = "MANUAL_REVIEW";
            }
          }
        }
      }
    }

    await this.store.saveReceipt(scope, { outcome, input }, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: actor.userId,
        entityType: "FinanceWorkspaceRuleAction",
        entityId: id,
        action: "finance.workspace-rules.action-recorded",
        metadata: {
          workspaceId: scope.workspaceId,
          source: input.source,
          action: outcome.action,
          status: outcome.status,
          version: outcome.policyVersion,
        },
      },
      tx
    );
    return outcome;
  }

  private async canUseOwner(
    actor: PaymentBatchActor,
    input: FinanceRuleOwnerEvent,
    tx: TransactionContext
  ) {
    try {
      await this.workspaces.execute(actor);
      const { permissions } = await this.permissions.execute(actor, tx);
      const grants = computeEffectivePermissionSet([
        ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
        ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
        ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
      ]);
      return input.source.kind === "BILL"
        ? hasPermission(grants, "purchasing.read") && hasPermission(grants, "purchasing.write")
        : hasPermission(grants, "expenses.claims.review") ||
            hasPermission(grants, "expenses.claims.bookkeeping");
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof ForbiddenError ||
        error instanceof NotFoundError
      )
        return false;
      throw error;
    }
  }

  private async notify(
    scope: FinanceRuleScope,
    outcome: FinanceRuleOutcome,
    action: keyof typeof notificationCopy,
    recipient: string,
    tx: TransactionContext
  ) {
    const payload: NotificationIntentPayload = {
      ...scope,
      recipientUserIds: [recipient],
      type: `finance.workspace-rule.${action.toLowerCase()}`,
      severity: action === "REMIND_REVIEWER" ? "warning" : "info",
      title: notificationCopy[action],
      resource: {
        module: "finance-inbox",
        entityType: outcome.source.kind,
        entityId: outcome.source.id,
      },
      dedupeKey: `finance-workspace-rule:${outcome.id}:${action}`,
      createdAt: outcome.updatedAt,
    };
    await this.outbox.enqueue(
      { tenantId: scope.tenantId, eventType: NOTIFICATION_EVENTS.INTENT, payload },
      tx
    );
  }
}

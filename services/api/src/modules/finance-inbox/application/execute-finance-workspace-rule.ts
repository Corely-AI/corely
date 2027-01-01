import {
  NOTIFICATION_EVENTS,
  type FinanceRuleOutcome,
  type FinanceRuleOwnerEvent,
  type FinanceRulePreview,
  type NotificationIntentPayload,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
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
import type { FinanceRuleOwnerFacts } from "../../../shared/finance-inbox/finance-rule-owner";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../shared/permissions/effective-permissions";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PaymentBatchHandoffService, PaymentBatchService } from "../../payment-batches/public";
import { TenantEntitlementService } from "../../platform/public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import { SupplierTopUps } from "../../purchasing/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { evaluateFinanceWorkspaceRules } from "../domain/finance-workspace-rules";
import { FinanceWorkspaceRuleStore, type FinanceRuleScope } from "./finance-workspace-rule-store";
import { ManageFinanceWorkspaceRules } from "./manage-finance-workspace-rules";

const actionId = (input: FinanceRuleOwnerEvent, deliveryKey?: string) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        input.source.kind,
        input.source.id,
        input.revision,
        input.event,
        input.evidenceId,
        ...(deliveryKey ? [deliveryKey] : []),
      ])
    )
    .digest("hex");

const notificationCopy = {
  en: {
    REMIND_REVIEWER: "A finance review is overdue",
    SETTLEMENT_FOLLOW_UP: "A finance settlement was recorded",
    CREDIT_FOLLOW_UP: "A supplier credit was recorded",
  },
  de: {
    REMIND_REVIEWER: "Eine Finanzprüfung ist überfällig",
    SETTLEMENT_FOLLOW_UP: "Eine Zahlung wurde erfasst",
    CREDIT_FOLLOW_UP: "Eine Lieferantengutschrift wurde erfasst",
  },
  vi: {
    REMIND_REVIEWER: "Có một hồ sơ tài chính quá hạn duyệt",
    SETTLEMENT_FOLLOW_UP: "Đã ghi nhận một khoản thanh toán",
    CREDIT_FOLLOW_UP: "Đã ghi nhận tín dụng từ nhà cung cấp",
  },
} as const;
type FollowUpAction = Exclude<keyof (typeof notificationCopy)["en"], "REMIND_REVIEWER">;

@Injectable()
export class ExecuteFinanceWorkspaceRule {
  constructor(
    private readonly store: FinanceWorkspaceRuleStore,
    private readonly manage: ManageFinanceWorkspaceRules,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly bills: VendorBillPaymentSource,
    private readonly topUps: SupplierTopUps,
    private readonly claims: ClaimPaymentSource,
    private readonly batches: PaymentBatchService,
    private readonly handoff: PaymentBatchHandoffService,
    @Inject(UNIT_OF_WORK) private readonly work: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(ctx: UseCaseContext) {
    const actor = await this.manage.authorize(ctx);
    const items = await this.store.outcomes(actor);
    const bills = await this.bills.canAccess(actor);
    const visible = await Promise.all(
      items.map(async (outcome) => {
        const { source } = outcome;
        const allowed =
          source.kind === "BILL"
            ? bills && Boolean(await this.bills.find(actor, source.id))
            : await this.claims.canReadFinanceRuleOutcome(actor, source.id);
        return allowed ? outcome : null;
      })
    );
    return { items: visible.filter((item) => item !== null) };
  }

  async handle(tenantId: string, input: FinanceRuleOwnerEvent) {
    if (input.event === "REVIEW_OVERDUE") return null;
    return this.run({ tenantId, workspaceId: input.workspaceId }, input);
  }

  async applyScheduledReview(
    actor: PaymentBatchActor,
    source: FinanceRuleOwnerEvent["source"],
    schedule: { revision: string; key: string; createdAt: string },
    isCurrent: () => Promise<boolean>,
    tx: TransactionContext
  ): Promise<{ send: boolean; title?: string }> {
    await this.store.lock(actor, tx);
    const policy = await this.store.read(actor, tx);
    if (
      !policy.enabled ||
      !policy.rules.some((rule) => rule.enabled && rule.followUps.includes("OVERDUE_REVIEW"))
    ) {
      return { send: true };
    }

    const owner = source.kind === "BILL" ? this.bills : this.claims;
    await owner.lock(actor, [source.id], tx);
    if (!(await isCurrent())) return { send: false };
    const facts = await owner.financeRuleFacts(actor, source.id, tx);
    if (!facts?.hasPendingReview) return { send: true };
    const match = evaluateFinanceWorkspaceRules(policy, facts.sample);
    if (match.decision !== "MATCHED" || !match.followUps.includes("OVERDUE_REVIEW")) {
      return { send: true };
    }

    const input: FinanceRuleOwnerEvent = {
      workspaceId: actor.workspaceId,
      actorUserId: actor.userId,
      source,
      revision: schedule.revision,
      occurredAt: schedule.createdAt,
      event: "REVIEW_OVERDUE",
    };
    const id = actionId(input, schedule.key);
    const finance = await this.handoff.financeAssignment(actor, tx);
    if (!(await this.store.receipt(actor, id, tx))) {
      await this.recordOutcome(
        actor,
        input,
        {
          id,
          rule: match.matches[0],
          policyVersion: policy.version,
          source,
          event: input.event,
          action: "REMIND_REVIEWER",
          status: "SUCCEEDED",
          reason: null,
          batchId: null,
          attempts: 1,
          updatedAt: schedule.createdAt,
        },
        actor.userId,
        tx
      );
    }
    return { send: true, title: notificationCopy[finance.language].REMIND_REVIEWER };
  }

  async retry(id: string, ctx: UseCaseContext) {
    const actor = await this.manage.authorize(ctx);
    const previous = await this.store.receipt(actor, id);
    if (!previous) throw new NotFoundError("Finance rule action not found");
    const { source } = previous.input;
    const allowed =
      source.kind === "BILL"
        ? (await this.bills.canAccess(actor)) && Boolean(await this.bills.find(actor, source.id))
        : await this.claims.canReadFinanceRuleOutcome(actor, source.id);
    if (!allowed) {
      throw new NotFoundError("Finance rule action not found");
    }
    if (previous.outcome.status !== "FAILED") return previous.outcome;
    return this.run(actor, previous.input, actor.userId);
  }

  private async run(scope: FinanceRuleScope, input: FinanceRuleOwnerEvent, retryUserId?: string) {
    const attempt: { outcome?: FinanceRuleOutcome } = {};
    try {
      return await this.work.withinTransaction((tx) =>
        this.execute(
          scope,
          input,
          tx,
          (outcome) => {
            attempt.outcome = outcome;
          },
          retryUserId
        )
      );
    } catch (error) {
      const knownFailure =
        error instanceof ConflictError ||
        error instanceof ForbiddenError ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundError ||
        error instanceof ValidationError;
      const failed = attempt.outcome;
      if (!failed || !knownFailure) throw error;

      // The owner transaction rolled back. Store only its failed attempt in a new transaction.
      return this.work.withinTransaction(async (tx) => {
        await this.store.lock(scope, tx);
        const current = await this.store.receipt(scope, failed.id, tx);
        if (current && current.outcome.attempts >= failed.attempts) return current.outcome;
        const outcome: FinanceRuleOutcome = {
          ...failed,
          status: "FAILED",
          reason:
            error instanceof ForbiddenError || error instanceof ForbiddenException
              ? "ACCESS_CHANGED"
              : "UNAVAILABLE",
          batchId: null,
        };
        await this.recordOutcome(scope, input, outcome, retryUserId ?? input.actorUserId, tx);
        return outcome;
      });
    }
  }

  private async execute(
    scope: FinanceRuleScope,
    input: FinanceRuleOwnerEvent,
    tx: TransactionContext,
    observeAttempt: (outcome: FinanceRuleOutcome) => void,
    retryUserId?: string
  ) {
    await this.store.lock(scope, tx);
    const id = actionId(input);
    const previous = await this.store.receipt(scope, id, tx);
    if (previous && (!retryUserId || previous.outcome.status !== "FAILED")) return previous.outcome;

    const policy = await this.store.read(scope, tx);
    if (!previous && (!policy.enabled || !policy.updatedAt || policy.updatedAt > input.occurredAt))
      return null;

    const actor = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      userId: retryUserId ?? input.actorUserId,
    };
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
          const trackAction = (action: FinanceRuleOutcome["action"]) =>
            observeAttempt({ ...outcome, action });
          const result =
            input.event === "APPROVED"
              ? await this.applyApproval(actor, input, match, outcome.id, tx, trackAction)
              : await this.applyFollowUp(actor, input, current, match, outcome, tx, trackAction);
          Object.assign(outcome, result);
        }
      }
    }

    await this.recordOutcome(scope, input, outcome, actor.userId, tx);
    return outcome;
  }

  private async recordOutcome(
    scope: FinanceRuleScope,
    input: FinanceRuleOwnerEvent,
    outcome: FinanceRuleOutcome,
    userId: string,
    tx: TransactionContext
  ) {
    await this.store.saveReceipt(scope, { outcome, input }, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        entityType: "FinanceWorkspaceRuleAction",
        entityId: outcome.id,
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
  }

  private async applyApproval(
    actor: PaymentBatchActor,
    input: FinanceRuleOwnerEvent,
    match: FinanceRulePreview,
    id: string,
    tx: TransactionContext,
    trackAction: (action: FinanceRuleOutcome["action"]) => void
  ): Promise<Partial<FinanceRuleOutcome>> {
    const action = match.onApproval;
    if (action === "MANUAL") return { reason: "MANUAL_REVIEW" };
    trackAction(action);

    const owner = input.source.kind === "BILL" ? this.bills : this.claims;
    const configured =
      action === "REQUEST_ELIGIBLE"
        ? (await this.handoff.financeAssignment(actor, tx)).userIds
        : [];
    let operator: PaymentBatchActor | undefined;
    for (const userId of new Set([...configured, actor.userId])) {
      const candidate = { ...actor, userId };
      if (
        (await this.canUseOwner(candidate, input, tx)) &&
        (await owner.canAccess(candidate, tx))
      ) {
        operator = candidate;
        break;
      }
    }
    if (!operator) return { action, status: "FAILED", reason: "ACCESS_CHANGED" };

    const eligible = await this.batches.requireRuleSelection(input.source, operator, tx);
    if (eligible.state !== "READY" || !eligible.revision) {
      return {
        action,
        status: "FAILED",
        reason: eligible.state === "HELD" ? "HELD" : "UNAVAILABLE",
      };
    }
    if (action === "REQUEST_ELIGIBLE") return { action, status: "SUCCEEDED" };

    const batch = await this.batches.create(
      [{ source: input.source, revision: eligible.revision }],
      id,
      { ...actor, transaction: tx }
    );
    return { action, status: "SUCCEEDED", batchId: batch.manifest.id };
  }

  private async applyFollowUp(
    actor: PaymentBatchActor,
    input: FinanceRuleOwnerEvent,
    current: FinanceRuleOwnerFacts,
    match: FinanceRulePreview,
    outcome: FinanceRuleOutcome,
    tx: TransactionContext,
    trackAction: (action: FinanceRuleOutcome["action"]) => void
  ): Promise<Partial<FinanceRuleOutcome>> {
    let action: FollowUpAction;
    let users: string[];
    const finance = await this.handoff.financeAssignment(actor, tx);
    if (
      input.event === "SETTLEMENT_RECORDED" &&
      current.settled &&
      match.followUps.includes("SETTLEMENT")
    ) {
      action = "SETTLEMENT_FOLLOW_UP";
      users = finance.userIds;
    } else if (
      input.event === "CREDIT_RECORDED" &&
      input.source.kind === "BILL" &&
      input.evidenceId &&
      match.followUps.includes("SUPPLIER_CREDIT")
    ) {
      if (!(await this.topUps.hasFinanceRuleCredit(actor, input.source.id, input.evidenceId, tx))) {
        return { reason: "SOURCE_CHANGED" };
      }
      action = "CREDIT_FOLLOW_UP";
      users = finance.userIds;
    } else {
      return { reason: "MANUAL_REVIEW" };
    }

    trackAction(action);
    const owner = input.source.kind === "BILL" ? this.bills : this.claims;
    const recipients: string[] = [];
    for (const userId of new Set(users)) {
      const recipient = { ...actor, userId };
      if (!(await this.canUseOwner(recipient, input, tx))) continue;
      if (
        (await owner.canAccess(recipient, tx)) &&
        (await owner.find(recipient, input.source.id, tx))
      ) {
        recipients.push(userId);
      }
    }
    if (!recipients.length) return { action, status: "FAILED", reason: "ACCESS_CHANGED" };
    await this.notify(actor, outcome, action, recipients, finance.language, tx);
    return { action, status: "SUCCEEDED" };
  }

  private async canUseOwner(
    actor: PaymentBatchActor,
    input: FinanceRuleOwnerEvent,
    tx: TransactionContext
  ) {
    try {
      await this.workspaces.execute(actor, tx);
      if (
        !(await this.entitlements.isAppEnabled(
          actor.tenantId,
          input.source.kind === "BILL" ? "purchasing" : "expenses",
          tx
        ))
      )
        return false;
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
    action: FollowUpAction,
    recipients: string[],
    language: keyof typeof notificationCopy,
    tx: TransactionContext
  ) {
    const payload: NotificationIntentPayload = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      recipientUserIds: recipients,
      type: `finance.workspace-rule.${action.toLowerCase()}`,
      severity: "info",
      title: notificationCopy[language][action],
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

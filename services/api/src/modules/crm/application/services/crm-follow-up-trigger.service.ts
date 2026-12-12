import { Inject, Injectable } from "@nestjs/common";
import {
  CrmDealTransitionFactSchema,
  CrmFollowUpRuleSchema,
  SetCrmFollowUpRuleSchema,
  type SetCrmFollowUpRule,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ForbiddenError,
  isErr,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CRM_FOLLOW_UP_RULE_PORT,
  type CrmFollowUpRulePort,
} from "../ports/crm-follow-up-rule.port";
import { CRM_REPORT_QUERY_PORT, type CrmReportQueryPort } from "../ports/crm-report-query.port";
import { CrmApplication } from "../crm.application";
import { CrmJobAccessService } from "./crm-job-access.service";
@Injectable()
export class CrmFollowUpTriggerService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly app: CrmApplication,
    @Inject(CRM_FOLLOW_UP_RULE_PORT) private readonly policies: CrmFollowUpRulePort,
    @Inject(CRM_REPORT_QUERY_PORT) private readonly queries: CrmReportQueryPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}
  private actor(ctx: UseCaseContext, tx?: TransactionContext) {
    return this.access.assert(
      ctx,
      ["crm.automations.manage", "crm.deals.read", "crm.activities.read", "crm.activities.manage"],
      tx
    );
  }
  async get(ctx: UseCaseContext) {
    const actor = await this.actor(ctx);
    const stored = await this.policies.get(actor);
    await this.actor(ctx);
    return CrmFollowUpRuleSchema.parse(
      stored || {
        version: 0,
        ownerUserId: null,
        approvedAt: null,
        enabled: false,
        subject: "Customer handoff",
        dueDays: 1,
      }
    );
  }
  async set(raw: SetCrmFollowUpRule, ctx: UseCaseContext) {
    const input = SetCrmFollowUpRuleSchema.parse(raw),
      actor = await this.actor(ctx);
    const { idempotencyKey, ...fields } = input;
    await this.commands.runTransactional(
      JSON.stringify(["crm.follow-up.rule", actor, idempotencyKey]),
      async (tx) => {
        await this.actor(ctx, tx);
        await this.policies.lock(actor, tx);
        const current = await this.policies.get(actor, tx);
        if ((current?.version || 0) !== input.expectedVersion) {
          throw new ConflictError("The policy changed; reload before saving");
        }
        const policy = {
          enabled: input.enabled,
          subject: input.subject,
          dueDays: input.dueDays,
          version: (current?.version || 0) + 1,
          ownerUserId: actor.userId,
          approvedAt: this.clock.now().toISOString(),
        };
        await this.policies.save(actor, policy, tx);
        const payload = {
          workspaceId: actor.workspaceId,
          version: policy.version,
          enabled: policy.enabled,
        };
        await this.audit.log(
          {
            tenantId: actor.tenantId,
            userId: actor.userId,
            action: "crm.follow-up.rule.changed",
            entityType: "crm.follow-up.rule",
            entityId: actor.workspaceId,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: actor.tenantId, eventType: "crm.follow-up.rule.changed", payload },
          tx
        );
        return policy.version;
      },
      stableDigest(fields)
    );
    return this.get(ctx);
  }
  async onWon(tenantId: string, raw: unknown) {
    const event = CrmDealTransitionFactSchema.parse(raw);
    if (
      !event.workspaceId ||
      !event.occurredAt ||
      event.status !== "WON" ||
      event.version === undefined ||
      !event.pipelineId
    ) {
      return { outcome: "LEGACY_OR_UNSUPPORTED" };
    }
    if (Date.parse(event.occurredAt) > this.clock.now().getTime() + 60000) {
      return { outcome: "INVALID_TIMESTAMP" };
    }
    const scope = { tenantId, workspaceId: event.workspaceId };
    const initial = await this.policies.get(scope);
    if (
      !initial?.enabled ||
      !initial.ownerUserId ||
      !initial.approvedAt ||
      Date.parse(event.occurredAt) < Date.parse(initial.approvedAt)
    ) {
      return { outcome: "DISABLED_OR_PRIOR" };
    }
    const ctx: UseCaseContext = { ...scope, userId: initial.ownerUserId };
    return this.commands.runTransactional(
      JSON.stringify(["crm.won.follow-up", scope, event.dealId, event.version]),
      async (tx) => {
        await this.policies.lock(scope, tx);
        const policy = await this.policies.get(scope, tx);
        if (
          !policy?.enabled ||
          policy.version !== initial.version ||
          policy.ownerUserId !== initial.ownerUserId
        ) {
          return { outcome: "POLICY_CHANGED" };
        }
        try {
          await this.actor(ctx, tx);
        } catch (error) {
          if (error instanceof ForbiddenError) {
            return { outcome: "ACCESS_REVOKED" };
          }
          throw error;
        }
        const signal = await this.queries.source(
          tenantId,
          event.dealId,
          this.clock.now(),
          tx,
          true
        );
        if (
          !signal ||
          signal.status !== "WON" ||
          signal.source.version !== event.version ||
          signal.pipelineId !== event.pipelineId
        ) {
          return { outcome: "STALE_SOURCE" };
        }
        if (signal.openFollowUps) {
          return { outcome: "EXISTING_FOLLOW_UP" };
        }
        const dueAt = new Date(
          Date.parse(event.occurredAt) + policy.dueDays * 86400000
        ).toISOString();
        const subject = (policy.subject + ": " + signal.source.title).slice(0, 300);
        const created = await this.app.createActivity.execute(
          {
            type: "TASK",
            subject,
            dealId: event.dealId,
            dueAt,
            assignedToUserId: policy.ownerUserId,
            metadata: { crmWonFollowUpVersion: policy.version, sourceDealVersion: event.version },
          },
          { ...ctx, transaction: tx }
        );
        if (isErr(created)) {
          throw created.error;
        }
        const payload = {
          workspaceId: scope.workspaceId,
          dealId: event.dealId,
          activityId: created.value.activity.id,
          dealVersion: event.version,
          policyVersion: policy.version,
        };
        await this.audit.log(
          {
            tenantId,
            userId: policy.ownerUserId,
            action: "crm.follow-up.trigger.applied",
            entityType: "crm.activity",
            entityId: created.value.activity.id,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId, eventType: "crm.follow-up.trigger.applied", payload },
          tx
        );
        await this.actor(ctx, tx);
        return { outcome: "CREATED", activityId: created.value.activity.id };
      },
      stableDigest(event)
    );
  }
}

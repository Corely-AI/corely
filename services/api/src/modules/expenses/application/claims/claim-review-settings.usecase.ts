import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  ExpenseClaimReviewSettingsInputSchema,
  ExpenseClaimReviewerCode,
  type ApprovalRules,
  type ExpenseClaimReviewSettings,
  type ExpenseClaimReviewSettingsInput,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  type AuditPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { lastSubmission } from "../../domain/claims/expense-claim";
import { ApprovalPolicyService } from "../../../approvals/public";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimAccessService, type ClaimAuthorization } from "./claim-access.service";
import { commandIdentity } from "./claim-commands.service";
import {
  ExpenseClaimRepository,
  type ClaimReviewSettingsRecord,
  type ClaimScope,
} from "./claim-repository.port";
import { ClaimRoutingService } from "./claim-routing.service";

/** Who reviews which claims, and from which amount an employee has to justify a claim. */
@Injectable()
export class ClaimReviewSettingsUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    private readonly routing: ClaimRoutingService,
    @Inject(ApprovalPolicyService)
    private readonly policies: Pick<ApprovalPolicyService, "createClaimReviewPolicy">,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async get(ctx: UseCaseContext): Promise<ExpenseClaimReviewSettings> {
    const { scope } = await this.access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.settings);
    return this.view(scope, await this.repo.settings(scope));
  }

  async save(
    raw: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<ExpenseClaimReviewSettings> {
    const input = ExpenseClaimReviewSettingsInputSchema.parse(raw);
    const { scope } = await this.access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.settings);
    return this.repo.transaction(scope, async (tx) => {
      const auth = await this.access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.settings, tx);
      const command = commandIdentity(auth.userId, key, input);
      const current = await this.repo.settings(scope, tx);
      if (current?.lastCommand.key === command.key) {
        if (current.lastCommand.fingerprint !== command.fingerprint) {
          throw new ConflictException("The idempotency key is already used for another command");
        }
        return this.view(scope, current, tx);
      }
      if ((current?.version ?? 0) !== input.version) {
        throw new ConflictException("The settings changed. Reload them before trying again.");
      }
      await this.assertReviewers(scope, input, tx);
      const settings: ClaimReviewSettingsRecord = {
        version: input.version + 1,
        ...(await this.savePolicies(auth, input, current, tx)),
        limits: input.limits,
        requireMealParticipants:
          input.requireMealParticipants ?? current?.requireMealParticipants ?? false,
        lastCommand: command,
      };
      await this.repo.saveSettings(scope, settings, tx);
      const routedLegacyClaims = await this.routeLegacySubmissions(scope, tx);
      const { version: previousVersion, ...configured } = input;
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: auth.userId,
          action: "expenses.claim-settings.changed",
          entityType: "ExpenseClaimSettings",
          entityId: scope.workspaceId,
          metadata: {
            workspaceId: scope.workspaceId,
            previousVersion,
            ...configured,
            routedLegacyClaims,
          },
        },
        tx
      );
      return this.view(scope, settings, tx);
    });
  }

  private async routeLegacySubmissions(scope: ClaimScope, tx: TransactionContext) {
    let count = 0;
    for (const claim of await this.repo.unassignedSubmissions(scope, tx)) {
      const submission = lastSubmission(claim);
      if (!submission) {
        continue;
      }
      const { amountCents, currency, missingReceiptReason } = submission.facts;
      const route = await this.routing.findRoute(
        scope,
        claim.claimantUserId,
        { amountCents, currency },
        tx
      );
      if (!route) {
        continue;
      }
      const exceptions =
        missingReceiptReason &&
        !submission.exceptions.some(({ code }) => code === "MISSING_RECEIPT")
          ? [
              ...submission.exceptions,
              { code: "MISSING_RECEIPT" as const, reason: missingReceiptReason, limitCents: null },
            ]
          : submission.exceptions;
      await this.repo.save(
        scope,
        {
          ...claim,
          approval: route.approval,
          submissions: [...claim.submissions.slice(0, -1), { ...submission, exceptions }],
          version: claim.version + 1,
          updatedAt: this.clock.now().toISOString(),
        },
        tx
      );
      count++;
    }
    return count;
  }

  private async assertReviewers(
    scope: ClaimScope,
    input: ExpenseClaimReviewSettingsInput,
    tx: TransactionContext
  ) {
    const { reviewerUserId, alternateReviewerUserId, thresholds } = input;
    const ids = new Set([
      reviewerUserId,
      ...(alternateReviewerUserId ? [alternateReviewerUserId] : []),
      ...thresholds.map((threshold) => threshold.reviewerUserId),
    ]);
    for (const userId of ids) {
      if (!(await this.access.canReview(scope, userId, tx))) {
        throw new BadRequestException({
          code: ExpenseClaimReviewerCode,
          message: "Every reviewer needs permission to review expense claims",
        });
      }
    }
  }

  /** Unchanged routes keep their policy. Claims under review keep the policy they were sent to. */
  private async savePolicies(
    auth: ClaimAuthorization,
    input: ExpenseClaimReviewSettingsInput,
    current: ClaimReviewSettingsRecord | null,
    tx: TransactionContext
  ) {
    const ensure = async (
      name: string,
      reviewerUserId: string,
      rules: ApprovalRules,
      previousId: string | null | undefined
    ) => {
      const previous = previousId && (await this.routing.policy(auth.scope, previousId, tx));
      if (previousId && previous && previous.reviewerUserId === reviewerUserId) {
        return previousId;
      }
      const route = { name, reviewerUserId, rules };
      const { tenantId } = auth.scope;
      return (await this.policies.createClaimReviewPolicy(tenantId, route, auth.userId, tx)).id;
    };
    const { reviewerUserId, alternateReviewerUserId } = input;
    const thresholds: ClaimReviewSettingsRecord["thresholds"] = [];
    for (const { currency, amountCents, reviewerUserId: reviewer } of input.thresholds) {
      const previous = current?.thresholds.find(
        (item) => item.currency === currency && item.amountCents === amountCents
      );
      const rules: ApprovalRules = {
        all: [
          { field: "currency", operator: "eq", value: currency },
          { field: "amountCents", operator: "gte", value: amountCents },
        ],
      };
      const name = `Expense claims from ${amountCents} ${currency} minor units`;
      thresholds.push({
        currency,
        amountCents,
        policyId: await ensure(name, reviewer, rules, previous?.policyId),
      });
    }
    return {
      defaultPolicyId: await ensure(
        "Expense claims: default reviewer",
        reviewerUserId,
        {},
        current?.defaultPolicyId
      ),
      alternatePolicyId: alternateReviewerUserId
        ? await ensure(
            "Expense claims: alternate reviewer",
            alternateReviewerUserId,
            {},
            current?.alternatePolicyId
          )
        : null,
      thresholds,
    };
  }

  private async view(
    scope: ClaimScope,
    settings: ClaimReviewSettingsRecord | null,
    tx?: TransactionContext
  ): Promise<ExpenseClaimReviewSettings> {
    const unavailable = new Set<string>();
    const reviewer = async (policyId: string | null | undefined) => {
      const policy = policyId ? await this.routing.policy(scope, policyId, tx) : null;
      if (policy && !(await this.access.canReview(scope, policy.reviewerUserId, tx))) {
        unavailable.add(policy.reviewerUserId);
      }
      return policy?.reviewerUserId ?? null;
    };
    const thresholds: ExpenseClaimReviewSettings["thresholds"] = [];
    for (const { policyId, currency, amountCents } of settings?.thresholds ?? []) {
      const reviewerUserId = await reviewer(policyId);
      if (reviewerUserId) {
        thresholds.push({ currency, amountCents, reviewerUserId });
      }
    }
    return {
      version: settings?.version ?? 0,
      reviewerUserId: await reviewer(settings?.defaultPolicyId),
      alternateReviewerUserId: await reviewer(settings?.alternatePolicyId),
      thresholds,
      limits: settings?.limits ?? [],
      requireMealParticipants: settings?.requireMealParticipants ?? false,
      unavailableReviewerIds: [...unavailable],
    };
  }
}
